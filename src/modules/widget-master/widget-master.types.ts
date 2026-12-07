export interface WidgetMasterListItem {
  widget_id: string;
  widget_code: string;
  widget_name: string;
  description: string;
}

export interface WidgetMasterDetail extends WidgetMasterListItem {
  status: boolean;
  effective_from: string | null;
  effective_to: string | null;
  required_data: unknown;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
}

export interface WidgetMasterListResponse {
  success: boolean;
  data: WidgetMasterListItem[];
}

export interface WidgetMasterDetailResponse {
  success: boolean;
  data: WidgetMasterDetail;
}
