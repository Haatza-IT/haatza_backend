/**
 * Dashboard Types and DTO Interfaces
 * Supports the unified Dashboard API with JSONB items and zero null values.
 */

export interface BannerItem {
  banner_image: string;
  title: string;
  content: string;
  redirect_category_id: string;
  redirect_url: string;
}

export interface CategoryTileItem {
  category_name: string;
  category_image: string;
  category_id: string;
}

export interface ProductItem {
  product_id: string;
  product_title: string;
  product_image: string;
  category_id: string;
  mrp: number;
  discount_price: number;
  discount_percentage: number;
  is_add_to_cart: boolean;
}

export interface WidgetPagination {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
  returned: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface CleanDashboardWidget {
  widget_id: string;
  widget_code?: string;
  widget_name: string;
  sequence: number;
  widget_redirect_to: string;
  redirect_category_id: string;
  redirect_product_id: string;
  section?: Record<string, any>;
  items: any[];
  pagination?: WidgetPagination;
}

export interface CustomerDashboardResponse {
  success: boolean;
  module: string;
  categoryId: string;
  territory?: string;
  warehouseId?: string;
  count: number;
  widgets: CleanDashboardWidget[];
}

export interface DashboardQueryDto {
  module: string;
  categoryId: string;
  territory?: string;
  placement: string;
  darkhouseId?: string;
  warehouseId?: string;
  raw?: boolean;
  page?: number;
  limit?: number;
}

export type CustomerDashboardQueryDto = DashboardQueryDto;

export interface DashboardWidget {
  widget_id: string;
  widget_name: string;
  widget_redirect_to: string;
  placement: string;
  sequence: number;
  territory: string;
  items: any[];
  product_id: string;
  category_id: string;
  warehouse_id: string;
  redirect_category_id: string;
  redirect_product_id: string;
  effective_from: string;
  effective_to: string;
  status: boolean;
  module: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface CreateDashboardDto {
  widget_id: string;
  widget_name: string;
  widget_redirect_to?: string | null;
  placement?: string | null;
  sequence?: number | null;
  territory?: string | null;
  items?: any[];
  product_id?: string | null;
  category_id?: string | null;
  darkhouse_id?: string | null;
  warehouse_id?: string | null;
  redirect_category_id?: string | null;
  redirect_product_id?: string | null;
  effective_from?: string | Date | null;
  effective_to?: string | Date | null;
  status?: boolean;
  module?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
}

export interface UpdateDashboardDto {
  widget_id?: string;
  widget_name?: string;
  widget_redirect_to?: string | null;
  placement?: string | null;
  sequence?: number | null;
  territory?: string | null;
  items?: any[];
  product_id?: string | null;
  category_id?: string | null;
  darkhouse_id?: string | null;
  warehouse_id?: string | null;
  redirect_category_id?: string | null;
  redirect_product_id?: string | null;
  effective_from?: string | Date | null;
  effective_to?: string | Date | null;
  status?: boolean;
  module?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
}

export interface DashboardResponse {
  success: boolean;
  data: DashboardWidget;
}

export interface DashboardListResponse {
  success: boolean;
  count: number;
  data: DashboardWidget[];
}

export interface DynamicCreateDashboardDto {
  widgetMasterId: string;
  widgetName: string;
  module: 'HAATZA' | 'LITE';
  categoryId: string;
  darkhouseId?: string;
  placement: 'DESKTOP' | 'mobile_app';
  territory?: string;
  effectiveFrom: Date;
  effectiveTo: Date;
  status: boolean;
  items: unknown[];
}

export type DynamicUpdateDashboardDto = DynamicCreateDashboardDto;

export interface UpdateDashboardStatusDto {
  status: boolean;
}

export interface DashboardAdminQueryDto {
  category_id?: string;
  module?: 'HAATZA' | 'LITE';
  darkhouse_id?: string;
  placement?: string;
}

export interface DashboardAdminWidget {
  widget_id: string;
  widget_master_id: string | null;
  widget_code: string | null;
  widget_name: string;
  module: string;
  category_id: string;
  darkhouse_id: string;
  placement: string;
  territory: string;
  sequence: number;
  effective_from: string;
  effective_to: string;
  status: boolean;
  items: any[];
}

export interface DashboardAdminWidgetResponse {
  success: boolean;
  data: DashboardAdminWidget;
}

export interface DashboardAdminListResponse {
  success: boolean;
  count: number;
  data: DashboardAdminWidget[];
}
