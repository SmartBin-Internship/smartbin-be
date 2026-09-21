import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { UserRole } from '../src/modules/users/entities/user.entity';
import { ValidationPipe } from '../src/common/pipes/validation.pipe';

/**
 * One CMS content record per `(page, section)`, proven against a real
 * database.
 *
 * The admin client filters used sections out of its picker and re-reads the
 * content list immediately before saving, but both checks happen before the
 * request they guard, so two admins creating the same section at once can both
 * pass them and both POST — leaving the public page with two records for one
 * section and no defined answer for which renders. Only the
 * `UQ_cms_contents_page_section` constraint can decide that race, which is why
 * this is an integration test: a mocked repository cannot enforce it, and the
 * simultaneous-create case is exactly the one unit tests cannot reach.
 */
describe('CMS content (page, section) uniqueness (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let adminToken: string;

  // A synthetic key, so the test never competes with real content for a
  // section an admin actually uses.
  const PAGE = 'about';
  const SECTION = `e2e-uniqueness-${Date.now()}`;

  const contentBody = (title: string) => ({
    type: 'page',
    title,
    page: PAGE,
    section: SECTION,
    heading: 'Concurrent create',
    body: 'Written by the uniqueness e2e spec.',
  });

  const countRows = async (): Promise<number> => {
    const [row] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM "cms_contents" WHERE "page" = $1 AND "section" = $2`,
      [PAGE, SECTION],
    );
    return row.count;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();

    dataSource = app.get(DataSource);

    // CMS writes are super-admin only (see `CmsController`).
    type AdminRow = { id: string; email: string; district: string | null };
    const [admin] = await dataSource.query<AdminRow[]>(
      `SELECT id, email, district FROM users WHERE role = 'super_admin' AND is_active = true LIMIT 1`,
    );

    const [created] = admin
      ? [admin]
      : await dataSource.query<AdminRow[]>(`
          INSERT INTO users (id, name, email, password_hash, role, is_active)
          VALUES (uuid_generate_v4(), 'E2E CMS Admin', 'e2e.cms.admin@smartbin.com', 'dummy_hash', 'super_admin', true)
          RETURNING id, email, district
        `);
    const superAdmin = created;

    adminToken = await app.get(JwtService).signAsync({
      sub: superAdmin.id,
      email: superAdmin.email,
      role: UserRole.SUPER_ADMIN,
      district: superAdmin.district || null,
    });
  });

  afterEach(async () => {
    await dataSource.query(
      `DELETE FROM "cms_contents" WHERE "page" = $1 AND "section" = $2`,
      [PAGE, SECTION],
    );
  });

  afterAll(async () => {
    await app.close();
  });

  const createContent = (title: string) =>
    request(app.getHttpServer())
      .post('/cms/contents')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(contentBody(title));

  it('stores the constraint the race is decided by', async () => {
    const rows = await dataSource.query<unknown[]>(
      `SELECT 1 FROM pg_constraint WHERE conname = 'UQ_cms_contents_page_section'`,
    );

    expect(rows).toHaveLength(1);
  });

  it('keeps only one record when the same section is created simultaneously', async () => {
    // Fired without awaiting in between: every request is in flight before any
    // of them commits, which is the interleaving no client-side pre-check can
    // see. Sequential creates would only prove the second admin loses.
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createContent(`Concurrent create ${index}`),
      ),
    );

    const statuses = responses.map((res) => res.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(4);
    expect(await countRows()).toBe(1);
  });

  it('answers a losing create with a message naming the page and section', async () => {
    await createContent('First').expect(201);

    const res = await createContent('Second');

    expect(res.status).toBe(409);
    expect(res.body.message).toContain(PAGE);
    expect(res.body.message).toContain(SECTION);
    expect(await countRows()).toBe(1);
  });

  it('rejects a batch create that duplicates an existing section, writing nothing', async () => {
    const created = await createContent('First').expect(201);

    // The Home-page editor saves a whole page in one batch; a duplicate inside
    // it has to take the whole transaction down rather than land some sections.
    const res = await request(app.getHttpServer())
      .patch('/cms/contents/batch')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        creates: [contentBody('Batched duplicate')],
        items: [
          {
            id: created.body.id,
            version: created.body.version,
            heading: 'Edited by the batch',
          },
        ],
      });

    expect(res.status).toBe(409);
    expect(await countRows()).toBe(1);

    // The sibling update rolled back with the rejected insert.
    const [row] = await dataSource.query<
      { heading: string; version: number }[]
    >(`SELECT "heading", "version" FROM "cms_contents" WHERE "id" = $1`, [
      created.body.id,
    ]);
    expect(row.heading).toBe('Concurrent create');
    expect(row.version).toBe(1);
  });

  it('rejects moving an existing record onto an occupied section', async () => {
    await createContent('Holds the section').expect(201);

    const other = await request(app.getHttpServer())
      .post('/cms/contents')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...contentBody('Elsewhere'), section: `${SECTION}-other` })
      .expect(201);

    const res = await request(app.getHttpServer())
      .patch(`/cms/contents/${other.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ version: other.body.version, section: SECTION });

    expect(res.status).toBe(409);

    await dataSource.query(`DELETE FROM "cms_contents" WHERE "id" = $1`, [
      other.body.id,
    ]);
  });
});
