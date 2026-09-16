import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { ValidationPipe } from '../../../common/pipes/validation.pipe';
import { CmsProductCapacity } from '../entities/cms-product.entity';
import { CmsContentType, CmsPublishPage } from '../entities/cms-content.entity';
import { CmsFaqCategory } from '../entities/cms-faq.entity';
import { CreateCmsProductDto } from './create-cms-product.dto';
import { CreateCmsContentDto } from './create-cms-content.dto';
import { CreateCmsFaqDto } from './create-cms-faq.dto';
import { UpdateCmsProductDto } from './update-cms-product.dto';
import { UpdateCmsContentDto } from './update-cms-content.dto';
import { UpdateCmsFaqDto } from './update-cms-faq.dto';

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
    category: CmsFaqCategory.GENERAL,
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

  describe('UpdateCmsProductDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(UpdateCmsProductDto, { name: null }));

    it('rejects an explicit null on a non-nullable optional field (status)', () =>
      rejects(UpdateCmsProductDto, { status: null }));

    it('rejects an explicit null on a non-nullable optional array (features)', () =>
      rejects(UpdateCmsProductDto, { features: null }));

    it('accepts a partial body that omits required fields', () =>
      resolvesTo(
        UpdateCmsProductDto,
        { tagline: 'Refreshed tagline' },
        { tagline: 'Refreshed tagline' },
      ));

    it('still allows a nullable field to be cleared with null', () =>
      resolvesTo(UpdateCmsProductDto, { price: null }, { price: null }));

    it('accepts a valid required-field update', () =>
      resolvesTo(
        UpdateCmsProductDto,
        { capacity: CmsProductCapacity.L20 },
        { capacity: CmsProductCapacity.L20 },
      ));
  });

  describe('UpdateCmsContentDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(UpdateCmsContentDto, { body: null }));

    it('rejects an explicit null on the non-nullable optional status', () =>
      rejects(UpdateCmsContentDto, { status: null }));

    it('accepts a partial body that omits required fields', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { heading: 'New heading' },
        { heading: 'New heading' },
      ));

    it('still allows a nullable field to be cleared with null', () =>
      resolvesTo(UpdateCmsContentDto, { image: null }, { image: null }));

    it('accepts a valid required-field update', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { type: CmsContentType.PAGE, page: CmsPublishPage.HOME },
        { type: CmsContentType.PAGE, page: CmsPublishPage.HOME },
      ));

    it('rejects a fields map containing a non-string value', () =>
      rejects(UpdateCmsContentDto, { fields: { hero: 1 } }));

    it('accepts a fields map whose values are all strings', () =>
      resolvesTo(
        UpdateCmsContentDto,
        { fields: { hero: 'media:uuid.png' } },
        { fields: { hero: 'media:uuid.png' } },
      ));
  });

  describe('UpdateCmsFaqDto', () => {
    it('rejects an explicit null on a required field', () =>
      rejects(UpdateCmsFaqDto, { question: null }));

    it('rejects an explicit null on the non-nullable optional order', () =>
      rejects(UpdateCmsFaqDto, { order: null }));

    it('rejects an explicit null on the non-nullable optional status', () =>
      rejects(UpdateCmsFaqDto, { status: null }));

    it('accepts a partial body that omits required fields', () =>
      resolvesTo(
        UpdateCmsFaqDto,
        { answer: 'Updated answer' },
        { answer: 'Updated answer' },
      ));

    it('accepts a valid required-field update', () =>
      resolvesTo(
        UpdateCmsFaqDto,
        { category: CmsFaqCategory.GENERAL },
        { category: CmsFaqCategory.GENERAL },
      ));
  });
});
