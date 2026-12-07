export interface AppBarCategoryDropdownItem {
  category_id: string;
  category_name: string;
  category_image: string;
  darkhouse_id: string;
  sequence: number;
  module: string;
}

export interface AppBarCategoryListResponse {
  success: boolean;
  data: AppBarCategoryDropdownItem[];
}
