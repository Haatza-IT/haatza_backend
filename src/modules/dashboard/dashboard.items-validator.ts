export type RequiredFieldType =
  | 'text'
  | 'imageUrl'
  | 'color'
  | 'url'
  | 'number'
  | 'boolean'
  | 'select'
  | 'datetime'
  | 'productRef'
  | 'categoryRef';

export interface RequiredFieldDef {
  key: string;
  label?: string;
  type: RequiredFieldType;
  required: boolean;
  maxLength?: number;
  options?: string[];
  default?: unknown;
}

export interface WidgetRequiredData {
  version?: number;
  sectionFields?: RequiredFieldDef[];
  items?: {
    min?: number;
    max?: number;
    fields?: RequiredFieldDef[];
  };
}

export interface ValidationFieldError {
  path: string;
  message: string;
}

export interface ValidateItemsResult {
  valid: boolean;
  errors: ValidationFieldError[];
  sanitizedItems: Record<string, unknown>[];
  section: Record<string, unknown>;
  itemsOnly: Record<string, unknown>[];
}

const VALID_REDIRECT_TYPES = new Set(['CATEGORY', 'PRODUCT', 'PROMO', 'URL']);
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const MAX_TITLE_LENGTH = 35;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isSectionWrapper(val: unknown): val is { _section: unknown } {
  return isPlainObject(val) && '_section' in val;
}

function isValidHttpUrl(val: string, httpsOnly = false): boolean {
  try {
    const parsed = new URL(val);
    if (httpsOnly) {
      return parsed.protocol === 'https:';
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isMissingValue(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string' && val.trim().length === 0) return true;
  return false;
}

/**
 * Validates and sanitizes one object (_section or one item) against a list of field definitions.
 * Only keys present in fieldDefs are kept (strict whitelist).
 */
function validateAndWhitelistObject(
  input: Record<string, unknown>,
  fieldDefs: RequiredFieldDef[],
  pathPrefix: string,
  errors: ValidationFieldError[],
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};

  for (const field of fieldDefs) {
    const path = `${pathPrefix}.${field.key}`;
    let value = input[field.key];

    // Apply field default (including explicit default for is_add_to_cart) when omitted or null
    if (value === undefined || value === null) {
      if ('default' in field && field.default !== undefined) {
        value = field.default;
      } else if (field.key === 'is_add_to_cart' && field.type === 'boolean') {
        value = true;
      }
    }

    if (isMissingValue(value)) {
      if (field.required) {
        errors.push({
          path,
          message: `${field.label || field.key} is required`,
        });
      }
      continue;
    }

    switch (field.type) {
      case 'text':
      case 'productRef':
      case 'categoryRef': {
        if (typeof value !== 'string') {
          errors.push({ path, message: `${field.key} must be a string` });
          break;
        }
        const trimmed = value.trim();
        const maxLen =
          field.key === 'title' || field.key === 'sectionTitle'
            ? Math.min(field.maxLength ?? MAX_TITLE_LENGTH, MAX_TITLE_LENGTH)
            : field.maxLength;
        if (maxLen !== undefined && trimmed.length > maxLen) {
          errors.push({
            path,
            message: `${field.label || field.key} must be at most ${maxLen} characters`,
          });
          break;
        }
        sanitized[field.key] = trimmed;
        break;
      }

      case 'imageUrl': {
        if (typeof value !== 'string' || !isValidHttpUrl(value.trim(), false)) {
          errors.push({
            path,
            message: `${field.label || field.key} must be a valid URL`,
          });
          break;
        }
        sanitized[field.key] = value.trim();
        break;
      }

      case 'url': {
        if (typeof value !== 'string' || !isValidHttpUrl(value.trim(), false)) {
          errors.push({
            path,
            message: `${field.label || field.key} must be a valid URL`,
          });
          break;
        }
        sanitized[field.key] = value.trim();
        break;
      }

      case 'color': {
        if (typeof value !== 'string' || !HEX_COLOR_REGEX.test(value.trim())) {
          errors.push({
            path,
            message: `${field.label || field.key} must be a valid #RRGGBB hex color`,
          });
          break;
        }
        sanitized[field.key] = value.trim();
        break;
      }

      case 'number': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          errors.push({
            path,
            message: `${field.label || field.key} must be a valid number`,
          });
          break;
        }
        sanitized[field.key] = value;
        break;
      }

      case 'boolean': {
        if (typeof value !== 'boolean') {
          errors.push({
            path,
            message: `${field.label || field.key} must be a boolean`,
          });
          break;
        }
        sanitized[field.key] = value;
        break;
      }

      case 'select': {
        if (typeof value !== 'string') {
          errors.push({ path, message: `${field.key} must be a string` });
          break;
        }
        const trimmed = value.trim();
        if (Array.isArray(field.options) && !field.options.includes(trimmed)) {
          errors.push({
            path,
            message: `${field.label || field.key} must be one of: ${field.options.join(', ')}`,
          });
          break;
        }
        sanitized[field.key] = trimmed;
        break;
      }

      case 'datetime': {
        if (typeof value !== 'string' || Number.isNaN(Date.parse(value.trim()))) {
          errors.push({
            path,
            message: `${field.label || field.key} must be a valid date/time`,
          });
          break;
        }
        sanitized[field.key] = value.trim();
        break;
      }

      default: {
        sanitized[field.key] = value;
      }
    }
  }

  return sanitized;
}

/**
 * Validates and whitelists dashboard widget items against widget_master.required_data.
 * - Section values (if sectionFields is non-empty) live in items[0]._section.
 * - Min/max item count applies ONLY to real item objects, never _section.
 * - Unknown keys are removed (whitelist only keys declared in required_data).
 */
export function validateAndSanitizeWidgetItems(
  rawItems: unknown,
  requiredDataRaw: unknown,
): ValidateItemsResult {
  const errors: ValidationFieldError[] = [];
  const requiredData: WidgetRequiredData = isPlainObject(requiredDataRaw)
    ? (requiredDataRaw as WidgetRequiredData)
    : {};

  if (!Array.isArray(rawItems)) {
    return {
      valid: false,
      errors: [{ path: 'items', message: 'items must be an array' }],
      sanitizedItems: [],
      section: {},
      itemsOnly: [],
    };
  }

  const sectionFields = Array.isArray(requiredData.sectionFields)
    ? requiredData.sectionFields
    : [];
  const hasSectionFields = sectionFields.length > 0;
  const itemFields = Array.isArray(requiredData.items?.fields)
    ? requiredData.items.fields
    : [];
  const minItems = requiredData.items?.min ?? 1;
  const maxItems = requiredData.items?.max ?? 10;

  let sanitizedSection: Record<string, unknown> = {};
  let rawItemEntries: Array<{ originalIndex: number; value: unknown }> = [];

  if (hasSectionFields) {
    if (rawItems.length > 0 && isSectionWrapper(rawItems[0])) {
      const sectionInput = rawItems[0]._section;
      if (!isPlainObject(sectionInput)) {
        errors.push({
          path: 'items[0]._section',
          message: '_section must be an object',
        });
      } else {
        sanitizedSection = validateAndWhitelistObject(
          sectionInput,
          sectionFields,
          'items[0]._section',
          errors,
        );
      }
      rawItemEntries = rawItems.slice(1).map((val, idx) => ({
        originalIndex: idx + 1,
        value: val,
      }));
    } else {
      // No _section wrapper provided: validate required sectionFields against empty object
      sanitizedSection = validateAndWhitelistObject(
        {},
        sectionFields,
        'items[0]._section',
        errors,
      );
      rawItemEntries = rawItems.map((val, idx) => ({
        originalIndex: idx,
        value: val,
      }));
    }
  } else {
    // Banner and category widgets must NOT contain _section
    if (rawItems.length > 0 && isSectionWrapper(rawItems[0])) {
      errors.push({
        path: 'items[0]._section',
        message: 'Section configuration is not supported for this widget type',
      });
    }
    rawItemEntries = rawItems.map((val, idx) => ({
      originalIndex: idx,
      value: val,
    }));
  }

  // Validate item count excluding _section
  if (rawItemEntries.length < minItems) {
    errors.push({
      path: 'items',
      message: `At least ${minItems} item(s) are required`,
    });
  }
  if (rawItemEntries.length > maxItems) {
    errors.push({
      path: 'items',
      message: `At most ${maxItems} item(s) are allowed`,
    });
  }

  const sanitizedItemObjects: Record<string, unknown>[] = [];
  const hasRedirectTypeField = itemFields.some((f) => f.key === 'redirectType');
  const hasMrpField = itemFields.some((f) => f.key === 'mrp');
  const hasDiscountPriceField = itemFields.some((f) => f.key === 'discount_price');

  for (const entry of rawItemEntries) {
    const itemPath = `items[${entry.originalIndex}]`;
    if (!isPlainObject(entry.value)) {
      errors.push({ path: itemPath, message: 'Each item must be an object' });
      continue;
    }

    const sanitizedItem = validateAndWhitelistObject(
      entry.value,
      itemFields,
      itemPath,
      errors,
    );

    // Banner redirect rule: redirectType must be valid and redirectUrl must be https when redirectType = URL
    if (hasRedirectTypeField) {
      const rType = sanitizedItem.redirectType;
      if (typeof rType === 'string') {
        if (!VALID_REDIRECT_TYPES.has(rType)) {
          errors.push({
            path: `${itemPath}.redirectType`,
            message: 'redirectType must be one of CATEGORY, PRODUCT, PROMO, URL',
          });
        } else if (rType === 'URL') {
          const rUrl = sanitizedItem.redirectUrl;
          if (typeof rUrl !== 'string' || !isValidHttpUrl(rUrl, true)) {
            errors.push({
              path: `${itemPath}.redirectUrl`,
              message: 'redirectUrl must be a valid https URL when redirectType is URL',
            });
          }
        }
      }
    }

    // Product price rule: discount_price must not exceed mrp
    if (
      hasMrpField &&
      hasDiscountPriceField &&
      typeof sanitizedItem.mrp === 'number' &&
      typeof sanitizedItem.discount_price === 'number' &&
      sanitizedItem.discount_price > sanitizedItem.mrp
    ) {
      errors.push({
        path: `${itemPath}.discount_price`,
        message: 'discount_price must not exceed mrp',
      });
    }

    sanitizedItemObjects.push(sanitizedItem);
  }

  const finalItems: Record<string, unknown>[] = hasSectionFields
    ? [{ _section: sanitizedSection }, ...sanitizedItemObjects]
    : sanitizedItemObjects;

  return {
    valid: errors.length === 0,
    errors,
    sanitizedItems: finalItems,
    section: sanitizedSection,
    itemsOnly: sanitizedItemObjects,
  };
}

/**
 * Customer GET helper: separates _section from items and whitelists keys using required_data.
 * Used only for new dashboard rows where widget_master_id is NOT null.
 */
export function extractSectionAndWhitelistItems(
  rawItemsInput: unknown,
  requiredDataRaw: unknown,
): { section: Record<string, unknown>; items: Record<string, unknown>[] } {
  const rawItems = Array.isArray(rawItemsInput) ? rawItemsInput : [];
  const requiredData: WidgetRequiredData = isPlainObject(requiredDataRaw)
    ? (requiredDataRaw as WidgetRequiredData)
    : {};

  const sectionFields = Array.isArray(requiredData.sectionFields)
    ? requiredData.sectionFields
    : [];
  const itemFields = Array.isArray(requiredData.items?.fields)
    ? requiredData.items.fields
    : [];
  const allowedSectionKeys = new Set(sectionFields.map((f) => f.key));
  const allowedItemKeys = new Set(itemFields.map((f) => f.key));

  let section: Record<string, unknown> = {};
  let rawItemObjects = rawItems;

  if (rawItems.length > 0 && isSectionWrapper(rawItems[0])) {
    const rawSection = isPlainObject(rawItems[0]._section) ? rawItems[0]._section : {};
    if (allowedSectionKeys.size > 0) {
      const cleanSection: Record<string, unknown> = {};
      for (const key of allowedSectionKeys) {
        if (key in rawSection && rawSection[key] !== undefined && rawSection[key] !== null) {
          cleanSection[key] = rawSection[key];
        }
      }
      section = cleanSection;
    }
    rawItemObjects = rawItems.slice(1);
  }

  const items: Record<string, unknown>[] = rawItemObjects
    .filter((item): item is Record<string, unknown> => isPlainObject(item))
    .map((item) => {
      const cleanItem: Record<string, unknown> = {};
      for (const field of itemFields) {
        if (allowedItemKeys.has(field.key)) {
          let val = item[field.key];
          if (val === undefined || val === null) {
            if ('default' in field && field.default !== undefined) {
              val = field.default;
            } else if (field.key === 'is_add_to_cart' && field.type === 'boolean') {
              val = true;
            }
          }
          if (val !== undefined && val !== null) {
            cleanItem[field.key] = val;
          }
        }
      }
      return cleanItem;
    });

  return { section, items };
}
