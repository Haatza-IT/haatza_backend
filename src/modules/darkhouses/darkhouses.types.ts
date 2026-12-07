export interface DarkhouseDropdownItem {
  darkhouse_id: string;
  name: string;
}

export interface DarkhouseListResponse {
  success: boolean;
  data: DarkhouseDropdownItem[];
}
