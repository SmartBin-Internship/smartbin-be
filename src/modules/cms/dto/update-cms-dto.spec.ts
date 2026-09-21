import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { ValidationPipe } from '../../../common/pipes/validation.pipe';
import { CmsProductCapacity } from '../entities/cms-product.entity';
import { CmsContentType, CmsPublishPage } from '../entities/cms-content.entity';
import { CmsFaqType } from '../entities/cms-faq.entity';
import { CreateCmsProductDto } from './create-cms-product.dto';
import { CreateCmsContentDto } from './create-cms-content.dto';
import { CreateCmsFaqDto } from './create-cms-faq.dto';
import { UpdateCmsProductDto } from './update-cms-product.dto';
import { UpdateCmsContentDto } from './update-cms-content.dto';
import { UpdateCmsFaqDto } from './update-cms-faq.dto';
import { BatchUpdateCmsContentDto } from './batch-update-cms-content.dto';

/**
 * Regression: an explicit `null` on a field backed by a non-nullable column
 * used to slip past validation and reach Postgres (HTTP 500):
 *
 *  - On PATCH, `PartialType` attached `@IsOptional()` to every field, so
 *    `{ "name": null }` passed. `skipNullProperties: false` fixes the fields
 *    that are required on create.
 *  - Fields that are *optional* on create (arrays, `status`, FAQ `order`) keep
 *    their own `@IsOptional()` even under `skipNullProperties: false`, so those
 *    now use `@ValidateIf((_, v) => v !== undefined)` instead — on both the
 *    create and the (inherited) update DTO.
 *
 * A genuinely nullable field (`price`, `image`, ...) must still accept `null`.
 */
describe('CMS DTO null handling', () => {
  const pipe = new ValidationPipe();

  const meta = (metatype: ArgumentMetadata['metatype']): ArgumentMetadata => ({
    type: 'body',
    metatype,
    data: '',
  });

  const rejects = (metatype: ArgumentMetadata['metatype'], body: object) =>
    expect(pipe.transform(body, meta(metatype))).rejects.toBeInstanceOf(
      BadRequestException,
    );

  const resolvesTo = (
    metatype: ArgumentMetadata['metatype'],
    body: object,
    expected: object,
  ) => expect(pipe.transform(body, meta(metatype))).resolves.toEqual(expected);

  const validProduct = {
    name: 'EcoBin 20',
    capacity: CmsProductCapacity.L20,
    tagline: 'Smart waste, sorted',
    description: 'A connected bin.',
  };

  const validContent = {
    type: CmsContentType.PAGE,
    title: 'Hero',
    page: CmsPublishPage.HOME,
    section: 'hero',
    heading: 'Welcome',
    body: 'Body copy.',
  };

  const validFaq = {
    question: 'How does it work?',
    answer: 'It just does.',
    type: CmsFaqType.GENERAL,
  };

  describe('CreateCmsProductDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(CreateCmsProductDto, { ...validProduct, name: null }));

    it('rejects an explicit null on a non-nullable optional field (status)', () =>
      rejects(CreateCmsProductDto, { ...validProduct, status: null }));

    it('rejects an explicit null on a non-nullable optional array (images)', () =>
      rejects(CreateCmsProductDto, { ...validProduct, images: null }));

    it('still accepts null on a nullable optional field (price)', () =>
      resolvesTo(
        CreateCmsProductDto,
        { ...validProduct, price: null },
        { ...validProduct, price: null },
      ));

    it('accepts a valid body that omits every optional field', () =>
      resolvesTo(CreateCmsProductDto, validProduct, validProduct));
  });

  describe('CreateCmsContentDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(CreateCmsContentDto, { ...validContent, body: null }));

    it('rejects an explicit null on the non-nullable optional status', () =>
      rejects(CreateCmsContentDto, { ...validContent, status: null }));

    it('still accepts null on a nullable optional field (image)', () =>
      resolvesTo(
        CreateCmsContentDto,
        { ...validContent, image: null },
        { ...validContent, image: null },
      ));

    // Regression: `fields` values are later `.split('|')`'d by
    // CmsService's reference-extraction logic — a non-string value must be
    // rejected here rather than reaching that code and throwing a 500.
    it('rejects a fields map containing a non-string value', () =>
      rejects(CreateCmsContentDto, {
        ...validContent,
        fields: { hero: 1 },
      }));

    it('rejects a fields map containing null/array values', () =>
      Promise.all([
        rejects(CreateCmsContentDto, {
          ...validContent,
          fields: { hero: null },
        }),
        rejects(CreateCmsContentDto, {
          ...validContent,
          fields: { hero: ['a', 'b'] },
        }),
      ]));

    it('rejects a fields value that is an array instead of an object', () =>
      rejects(CreateCmsContentDto, { ...validContent, fields: ['a'] }));

    it('accepts a fields map whose values are all strings', () =>
      resolvesTo(
        CreateCmsContentDto,
        { ...validContent, fields: { hero: 'media:uuid.png' } },
        { ...validContent, fields: { hero: 'media:uuid.png' } },
      ));
  });

  describe('CreateCmsFaqDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(CreateCmsFaqDto, { ...validFaq, question: null }));

    it('rejects an explicit null on the non-nullable optional order', () =>
      rejects(CreateCmsFaqDto, { ...validFaq, order: null }));

    it('rejects an explicit null on the non-nullable optional status', () =>
      rejects(CreateCmsFaqDto, { ...validFaq, status: null }));
  });

  // Every update body carries the optimistic-concurrency precondition — a
  // PATCH without it is rejected outright (fail closed) rather than written
  // blind, so a client that never read the record can't overwrite one.
  const version = 2;

  describe('UpdateCmsProductDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(UpdateCmsProductDto, { version, name: null }));

    it('rejects an explicit null on a non-nullable optional field (status)', () =>
      rejects(UpdateCmsProductDto, { version, status: null }));

    it('rejects an explicit null on a non-nullable optional array (features)', () =>
      rejects(UpdateCmsProductDto, { version, features: null }));

    it('rejects a body with no version', () =>
      rejects(UpdateCmsProductDto, { tagline: 'Refreshed tagline' }));

    it('rejects a non-integer or out-of-range version', () =>
      Promise.all([
        rejects(UpdateCmsProductDto, { version: '2', tagline: 'x' }),
        rejects(UpdateCmsProductDto, { version: 0, tagline: 'x' }),
      ]));

    it('accepts a partial body that omits required fields', () =>
      resolvesTo(
        UpdateCmsProductDto,
        { version, tagline: 'Refreshed tagline' },
        { version, tagline: 'Refreshed tagline' },
      ));

    it('still allows a nullable field to be cleared with null', () =>
      resolvesTo(
        UpdateCmsProductDto,
        { version, price: null },
        { version, price: null },
      ));

    it('accepts a valid required-field update', () =>
      resolvesTo(
        UpdateCmsProductDto,
        { version, capacity: CmsProductCapacity.L20 },
        { version, capacity: CmsProductCapacity.L20 },
      ));
  });

  describe('UpdateCmsContentDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(UpdateCmsContentDto, { version, body: null }));

    it('rejects an explicit null on the non-nullable optional status', () =>
      rejects(UpdateCmsContentDto, { version, status: null }));

    it('rejects a body with no version', () =>
      rejects(UpdateCmsContentDto, { heading: 'New heading' }));

    it('rejects a non-integer or out-of-range version', () =>
      Promise.all([
        rejects(UpdateCmsContentDto, { version: '2', heading: 'x' }),
        rejects(UpdateCmsContentDto, { version: 0, heading: 'x' }),
      ]));

    it('accepts a partial body that omits required fields', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { version, heading: 'New heading' },
        { version, heading: 'New heading' },
      ));

    it('still allows a nullable field to be cleared with null', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { version, image: null },
        { version, image: null },
      ));

    it('accepts a valid required-field update', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { version, type: CmsContentType.PAGE, page: CmsPublishPage.HOME },
        { version, type: CmsContentType.PAGE, page: CmsPublishPage.HOME },
      ));

    it('rejects a fields map containing a non-string value', () =>
      rejects(UpdateCmsContentDto, { version, fields: { hero: 1 } }));

    it('accepts a fields map whose values are all strings', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { version, fields: { hero: 'media:uuid.png' } },
        { version, fields: { hero: 'media:uuid.png' } },
      ));
  });

  describe('BatchUpdateCmsContentDto', () => {
    const id = '11111111-1111-4111-8111-111111111111';

    const create = {
      type: CmsContentType.PAGE,
      title: 'Home — Overview',
      page: CmsPublishPage.HOME,
      section: 'overview',
      heading: 'Overview',
      body: '',
    };

    it('rejects a batch with neither creates nor items', () =>
      Promise.all([
        rejects(BatchUpdateCmsContentDto, {}),
        rejects(BatchUpdateCmsContentDto, { items: [] }),
        rejects(BatchUpdateCmsContentDto, { creates: [], items: [] }),
      ]));

    it('rejects an item with no id, or no version', () =>
      Promise.all([
        rejects(BatchUpdateCmsContentDto, { items: [{ version }] }),
        rejects(BatchUpdateCmsContentDto, { items: [{ id }] }),
      ]));

    it('validates each item against the content rules', () =>
      rejects(BatchUpdateCmsContentDto, {
        items: [{ id, version, status: null }],
      }));

    it('validates each create against the content rules', () =>
      rejects(BatchUpdateCmsContentDto, {
        creates: [{ ...create, status: null }],
      }));

    it('accepts a batch of status-only updates', () =>
      resolvesTo(
        BatchUpdateCmsContentDto,
        { items: [{ id, version, status: 'published' }] },
        { creates: [], items: [{ id, version, status: 'published' }] },
      ));

    // A page being filled in for the first time creates some sections and
    // updates others in the same transaction.
    it('accepts creates and updates together', () =>
      resolvesTo(
        BatchUpdateCmsContentDto,
        { creates: [create], items: [{ id, version, status: 'published' }] },
        { creates: [create], items: [{ id, version, status: 'published' }] },
      ));

    it('accepts a batch of creates alone', () =>
      resolvesTo(
        BatchUpdateCmsContentDto,
        { creates: [create] },
        { creates: [create], items: [] },
      ));

    // `version` rides along on both: it is a required precondition on every
    // update now, so without it these would pass or fail on the wrong field.
    it('rejects a fields map containing a non-string value', () =>
      rejects(UpdateCmsContentDto, { fields: { hero: 1 }, version: 1 }));

    it('accepts a fields map whose values are all strings', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { fields: { hero: 'media:uuid.png' }, version: 1 },
        { fields: { hero: 'media:uuid.png' }, version: 1 },
      ));
  });

  describe('UpdateCmsFaqDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(UpdateCmsFaqDto, { question: null, version: 1 }));

    it('rejects an explicit null on the non-nullable optional order', () =>
      rejects(UpdateCmsFaqDto, { order: null, version: 1 }));

    it('rejects an explicit null on the non-nullable optional status', () =>
      rejects(UpdateCmsFaqDto, { status: null, version: 1 }));

    // The optimistic-concurrency precondition is what stops two admins who
    // both opened the same FAQ from overwriting each other's question/answer
    // /type wholesale, so it is not optional on a PATCH.
    it('rejects a body with no version', () =>
      rejects(UpdateCmsFaqDto, { answer: 'Updated answer' }));

    it('rejects a non-integer version', () =>
      rejects(UpdateCmsFaqDto, { answer: 'Updated answer', version: 'two' }));

    it('accepts a partial body that omits required fields', () =>
      resolvesTo(
        UpdateCmsFaqDto,
        { answer: 'Updated answer', version: 1 },
        { answer: 'Updated answer', version: 1 },
      ));

    it('accepts a valid required-field update', () =>
      resolvesTo(
        UpdateCmsFaqDto,
        { type: CmsFaqType.GENERAL, version: 4 },
        { type: CmsFaqType.GENERAL, version: 4 },
      ));
  });
});
