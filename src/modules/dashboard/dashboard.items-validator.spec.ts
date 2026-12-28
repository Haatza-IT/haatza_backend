import type { WidgetRequiredData } from './dashboard.items-validator';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validateAndSanitizeWidgetItems } = require('./dashboard.items-validator.ts');

// Mirrors W001 (Banner) required_data from widget_master
const BANNER_REQUIRED_DATA: WidgetRequiredData = {
  version: 1,
  sectionFields: [],
  items: {
    min: 1,
    max: 5,
    fields: [
      { key: 'imageUrl', label: 'Banner image', type: 'imageUrl', required: true },
      { key: 'title', label: 'Title', type: 'text', required: true, maxLength: 35 },
      { key: 'subtitle', label: 'Subtitle', type: 'text', required: false },
      { key: 'buttonText', label: 'Button text', type: 'text', required: false },
      { key: 'badge', label: 'Badge text', type: 'text', required: false },
      {
        key: 'redirectType',
        label: 'Redirect type',
        type: 'select',
        options: ['CATEGORY', 'PRODUCT', 'PROMO', 'URL'],
        required: true,
      },
      { key: 'redirectUrl', label: 'Redirect link', type: 'text', required: true },
      { key: 'bgColor', label: 'Background colour', type: 'color', required: false },
    ],
  },
};

// Mirrors W003 / W004 (Product Carousel / Timer Product Carousel) required_data
const PRODUCT_REQUIRED_DATA: WidgetRequiredData = {
  version: 1,
  sectionFields: [
    { key: 'sectionTitle', label: 'Section title', type: 'text', required: true, maxLength: 35 },
    { key: 'bgColor', label: 'Section background', type: 'color', required: false },
    { key: 'endTime', label: 'Timer end time', type: 'datetime', required: false },
  ],
  items: {
    min: 1,
    max: 3,
    fields: [
      { key: 'product_id', label: 'Product', type: 'productRef', required: true },
      { key: 'product_title', label: 'Product name', type: 'text', required: true },
      { key: 'product_image', label: 'Product image', type: 'imageUrl', required: true },
      { key: 'mrp', label: 'MRP', type: 'number', required: true },
      { key: 'discount_price', label: 'Selling price', type: 'number', required: true },
      { key: 'discount_percentage', label: 'Discount %', type: 'number', required: false },
      { key: 'is_add_to_cart', label: 'Show Add to Cart', type: 'boolean', default: true, required: false },
    ],
  },
};

describe('validateAndSanitizeWidgetItems', () => {
  it('1. accepts a valid product carousel with _section and items', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        { _section: { sectionTitle: 'More to Explore', bgColor: '#FFFFFF' } },
        {
          product_id: 'prod-1',
          product_title: 'Wireless Headphones',
          product_image: 'https://cdn.example.com/p1.png',
          mrp: 1999,
          discount_price: 1499,
          discount_percentage: 25,
          is_add_to_cart: false,
        },
      ],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, true);
    assert.deepEqual(res.errors, []);
    assert.equal(res.sanitizedItems.length, 2);
    assert.deepEqual(res.section, { sectionTitle: 'More to Explore', bgColor: '#FFFFFF' });
  });

  it('2. rejects missing required fields on item', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        {
          imageUrl: 'https://cdn.example.com/b1.png',
          // missing title
          redirectType: 'CATEGORY',
          redirectUrl: 'cat-123',
        },
      ],
      BANNER_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e: any) => e.path === 'items[0].title'));
  });

  it('3. rejects too many items (excluding _section from count)', () => {
    const item = {
      product_id: 'p1',
      product_title: 'Item',
      product_image: 'https://cdn.example.com/p1.png',
      mrp: 100,
      discount_price: 80,
    };
    const res = validateAndSanitizeWidgetItems(
      [{ _section: { sectionTitle: 'Top Picks' } }, item, item, item, item],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === 'items' && e.message.includes('At most 3')));
  });

  it('4. rejects too few items when only _section is sent', () => {
    const res = validateAndSanitizeWidgetItems(
      [{ _section: { sectionTitle: 'Empty Carousel' } }],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === 'items' && e.message.includes('At least 1')));
  });

  it('5. rejects bad URL on imageUrl field', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        {
          imageUrl: 'not-a-valid-url',
          title: 'Flash Sale',
          redirectType: 'PROMO',
          redirectUrl: 'promo-1',
        },
      ],
      BANNER_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === 'items[0].imageUrl'));
  });

  it('6. rejects http URL when redirectType is URL (https required)', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        {
          imageUrl: 'https://cdn.example.com/b1.png',
          title: 'External Promo',
          redirectType: 'URL',
          redirectUrl: 'http://example.com/offer',
        },
      ],
      BANNER_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(
      res.errors.some((e) => e.path === 'items[0].redirectUrl' && e.message.includes('https')),
    );
  });

  it('7. rejects banner title longer than 35 characters', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        {
          imageUrl: 'https://cdn.example.com/b1.png',
          title: 'This banner title is definitely longer than 35 chars',
          redirectType: 'CATEGORY',
          redirectUrl: 'cat-1',
        },
      ],
      BANNER_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === 'items[0].title' && e.message.includes('35')));
  });

  it('8. rejects bad hex colour (must be #RRGGBB)', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        {
          imageUrl: 'https://cdn.example.com/b1.png',
          title: 'Weekend Sale',
          redirectType: 'PROMO',
          redirectUrl: 'promo-weekend',
          bgColor: 'red',
        },
      ],
      BANNER_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === 'items[0].bgColor'));
  });

  it('9. removes unknown keys from both _section and items (whitelist)', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        { _section: { sectionTitle: 'Deals', hackerKey: 'drop-table' } },
        {
          product_id: 'p1',
          product_title: 'Shoes',
          product_image: 'https://cdn.example.com/shoes.png',
          mrp: 1000,
          discount_price: 750,
          extraUnknownField: 'should-be-removed',
        },
      ],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, true);
    assert.equal('hackerKey' in (res.sanitizedItems[0] as any)._section, false);
    assert.equal('extraUnknownField' in res.sanitizedItems[1], false);
  });

  it('10. validates _section separately from items and catches invalid _section color', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        { _section: { sectionTitle: 'Valid Title', bgColor: '#123' } },
        {
          product_id: 'p1',
          product_title: 'Watch',
          product_image: 'https://cdn.example.com/watch.png',
          mrp: 500,
          discount_price: 400,
        },
      ],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === 'items[0]._section.bgColor'));
  });

  it('11. rejects sectionTitle longer than 35 characters', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        { _section: { sectionTitle: 'A very very long section title exceeding thirty five' } },
        {
          product_id: 'p1',
          product_title: 'Bag',
          product_image: 'https://cdn.example.com/bag.png',
          mrp: 500,
          discount_price: 450,
        },
      ],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(
      res.errors.some(
        (e) => e.path === 'items[0]._section.sectionTitle' && e.message.includes('35'),
      ),
    );
  });

  it('12. accepts banner array without _section wrapper (and supports optional badge)', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        {
          imageUrl: 'https://cdn.example.com/hero.png',
          title: 'Hero Banner',
          badge: 'NEW',
          redirectType: 'URL',
          redirectUrl: 'https://haatza.com/sale',
        },
      ],
      BANNER_REQUIRED_DATA,
    );

    assert.equal(res.valid, true);
    assert.equal(res.sanitizedItems.length, 1);
    assert.equal('_section' in res.sanitizedItems[0], false);
    assert.equal(res.sanitizedItems[0].badge, 'NEW');
  });

  it('13. applies default is_add_to_cart = true when omitted', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        { _section: { sectionTitle: 'Trending' } },
        {
          product_id: 'p1',
          product_title: 'Bottle',
          product_image: 'https://cdn.example.com/bottle.png',
          mrp: 300,
          discount_price: 250,
        },
      ],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, true);
    assert.equal(res.itemsOnly[0].is_add_to_cart, true);
  });

  it('14. rejects discount_price greater than mrp', () => {
    const res = validateAndSanitizeWidgetItems(
      [
        { _section: { sectionTitle: 'Deals' } },
        {
          product_id: 'p1',
          product_title: 'Laptop Stand',
          product_image: 'https://cdn.example.com/stand.png',
          mrp: 1000,
          discount_price: 1200,
        },
      ],
      PRODUCT_REQUIRED_DATA,
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.path === 'items[1].discount_price'));
  });
});
