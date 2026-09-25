import { createPaginationMeta } from './pagination.util';

describe('createPaginationMeta', () => {
  it('computes total pages from total and limit', () => {
    expect(createPaginationMeta(45, 2, 10)).toEqual({
      total: 45,
      page: 2,
      limit: 10,
      totalPages: 5,
    });
  });

  it('reports a single page when there are no results', () => {
    expect(createPaginationMeta(0, 1, 10).totalPages).toBe(1);
  });

  it('clamps a zero or negative limit to 1', () => {
    expect(createPaginationMeta(3, 1, 0)).toEqual({
      total: 3,
      page: 1,
      limit: 1,
      totalPages: 3,
    });
  });
});
