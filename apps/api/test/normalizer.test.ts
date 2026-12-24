import { describe, it, expect } from 'vitest';
import { normalizeItem, normalizePayload, stripHtml } from '../src/services/normalizer.js';

describe('normalizer', () => {
  it('normalizes hot list payload', () => {
    const items = normalizePayload('zhihu', {
      data: [
        { id: '123', title: '<em>延锋</em> 数据泄露', desc: '摘要 <b>x</b>', hot: 12345, url: 'https://example.com/1' },
        { title: '第二篇', url: 'https://example.com/2' },
        { desc: 'missing title' }
      ]
    });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ source: 'zhihu', externalId: '123', title: '延锋 数据泄露', hot: '12345', rank: 1 });
    expect(items[1].itemKey).toHaveLength(40);
  });

  it('handles missing data safely', () => {
    expect(normalizePayload('zhihu', {})).toEqual([]);
    expect(normalizeItem('zhihu', null, 1)).toBeNull();
    expect(stripHtml('&amp; <i>a</i>')).toBe('& a');
  });

  it('uses url+title hash when external id absent', () => {
    const a = normalizeItem('s', { title: 't', url: 'https://x' }, 1)!;
    const b = normalizeItem('s', { title: 't', url: 'https://x' }, 2)!;
    expect(a.itemKey).toBe(b.itemKey);
  });
});
