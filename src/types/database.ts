export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      appointment_deposits: {
        Row: {
          amount: number;
          appointment_id: string;
          checked_at: string | null;
          contact_email: string | null;
          contact_name: string;
          created_at: string;
          currency: string;
          expires_at: string;
          id: string;
          invoice_payment_id: string | null;
          order_id: string | null;
          paid_at: string | null;
          payment_id: string | null;
          payment_method: string | null;
          provider: string;
          refund_amount: number | null;
          refund_id: string | null;
          refund_reason: string | null;
          refund_requested_at: string | null;
          refunded_at: string | null;
          status: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          appointment_id: string;
          checked_at?: string | null;
          contact_email?: string | null;
          contact_name: string;
          created_at?: string;
          currency?: string;
          expires_at: string;
          id?: string;
          invoice_payment_id?: string | null;
          order_id?: string | null;
          paid_at?: string | null;
          payment_id?: string | null;
          payment_method?: string | null;
          provider?: string;
          refund_amount?: number | null;
          refund_id?: string | null;
          refund_reason?: string | null;
          refund_requested_at?: string | null;
          refunded_at?: string | null;
          status?: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          appointment_id?: string;
          checked_at?: string | null;
          contact_email?: string | null;
          contact_name?: string;
          created_at?: string;
          currency?: string;
          expires_at?: string;
          id?: string;
          invoice_payment_id?: string | null;
          order_id?: string | null;
          paid_at?: string | null;
          payment_id?: string | null;
          payment_method?: string | null;
          provider?: string;
          refund_amount?: number | null;
          refund_id?: string | null;
          refund_reason?: string | null;
          refund_requested_at?: string | null;
          refunded_at?: string | null;
          status?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointment_deposits_appointment_fkey";
            columns: ["tenant_id", "appointment_id"];
            isOneToOne: true;
            referencedRelation: "appointments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_deposits_invoice_payment_fkey";
            columns: ["tenant_id", "invoice_payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_deposits_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      appointment_feedback: {
        Row: {
          appointment_id: string;
          comment: string | null;
          created_at: string;
          customer_id: string;
          expires_at: string;
          id: string;
          rating: number | null;
          requested_at: string;
          submitted_at: string | null;
          tenant_id: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          appointment_id: string;
          comment?: string | null;
          created_at?: string;
          customer_id: string;
          expires_at: string;
          id?: string;
          rating?: number | null;
          requested_at: string;
          submitted_at?: string | null;
          tenant_id: string;
          token_hash: string;
        };
        Update: {
          appointment_id?: string;
          comment?: string | null;
          created_at?: string;
          customer_id?: string;
          expires_at?: string;
          id?: string;
          rating?: number | null;
          requested_at?: string;
          submitted_at?: string | null;
          tenant_id?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointment_feedback_appointment_fkey";
            columns: ["tenant_id", "appointment_id"];
            isOneToOne: true;
            referencedRelation: "appointments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_feedback_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_feedback_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      appointment_reminders: {
        Row: {
          appointment_id: string;
          channel: string;
          created_at: string;
          hours_before: number;
          id: string;
          notification_id: string | null;
          send_at: string;
          sent_at: string | null;
          status: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          appointment_id: string;
          channel?: string;
          created_at?: string;
          hours_before: number;
          id?: string;
          notification_id?: string | null;
          send_at: string;
          sent_at?: string | null;
          status?: string;
          tenant_id: string;
        };
        Update: {
          appointment_id?: string;
          channel?: string;
          created_at?: string;
          hours_before?: number;
          id?: string;
          notification_id?: string | null;
          send_at?: string;
          sent_at?: string | null;
          status?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointment_reminders_appointment_fkey";
            columns: ["tenant_id", "appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_reminders_notification_fkey";
            columns: ["tenant_id", "notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_reminders_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      appointment_services: {
        Row: {
          appointment_id: string;
          blocked_end: string;
          blocked_start: string;
          buffer_after_min: number;
          buffer_before_min: number;
          created_at: string;
          end_at: string;
          id: string;
          is_active: boolean;
          position: number;
          price: number;
          resource_id: string | null;
          service_id: string;
          staff_id: string;
          start_at: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          appointment_id: string;
          blocked_end: string;
          blocked_start: string;
          buffer_after_min?: number;
          buffer_before_min?: number;
          created_at?: string;
          end_at: string;
          id?: string;
          is_active?: boolean;
          position: number;
          price: number;
          resource_id?: string | null;
          service_id: string;
          staff_id: string;
          start_at: string;
          tenant_id: string;
        };
        Update: {
          appointment_id?: string;
          blocked_end?: string;
          blocked_start?: string;
          buffer_after_min?: number;
          buffer_before_min?: number;
          created_at?: string;
          end_at?: string;
          id?: string;
          is_active?: boolean;
          position?: number;
          price?: number;
          resource_id?: string | null;
          service_id?: string;
          staff_id?: string;
          start_at?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointment_services_appointment_fkey";
            columns: ["tenant_id", "appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_services_resource_fkey";
            columns: ["tenant_id", "resource_id"];
            isOneToOne: false;
            referencedRelation: "resources";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_services_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_services_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_services_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      appointment_status_history: {
        Row: {
          appointment_id: string;
          changed_at: string;
          changed_by: string | null;
          changed_by_name: string | null;
          from_status: string | null;
          id: string;
          late: boolean;
          reason: string | null;
          tenant_id: string;
          to_status: string;
        };
        ComputedFields: never;
        Insert: {
          appointment_id: string;
          changed_at?: string;
          changed_by?: string | null;
          changed_by_name?: string | null;
          from_status?: string | null;
          id?: string;
          late?: boolean;
          reason?: string | null;
          tenant_id: string;
          to_status: string;
        };
        Update: {
          appointment_id?: string;
          changed_at?: string;
          changed_by?: string | null;
          changed_by_name?: string | null;
          from_status?: string | null;
          id?: string;
          late?: boolean;
          reason?: string | null;
          tenant_id?: string;
          to_status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointment_status_history_appointment_fkey";
            columns: ["tenant_id", "appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointment_status_history_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      appointments: {
        Row: {
          booking_policy_id: string | null;
          branch_id: string;
          cancelled_reason: string | null;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          end_at: string;
          id: string;
          idempotency_key: string | null;
          notes: string | null;
          primary_staff_id: string;
          reschedule_count: number;
          source: string;
          start_at: string;
          status: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          booking_policy_id?: string | null;
          branch_id: string;
          cancelled_reason?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          end_at: string;
          id?: string;
          idempotency_key?: string | null;
          notes?: string | null;
          primary_staff_id: string;
          reschedule_count?: number;
          source?: string;
          start_at: string;
          status?: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
          version?: number;
        };
        Update: {
          booking_policy_id?: string | null;
          branch_id?: string;
          cancelled_reason?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          end_at?: string;
          id?: string;
          idempotency_key?: string | null;
          notes?: string | null;
          primary_staff_id?: string;
          reschedule_count?: number;
          source?: string;
          start_at?: string;
          status?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "appointments_booking_policy_fkey";
            columns: ["tenant_id", "booking_policy_id"];
            isOneToOne: false;
            referencedRelation: "booking_policies";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointments_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointments_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointments_primary_staff_fkey";
            columns: ["tenant_id", "primary_staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "appointments_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_policies: {
        Row: {
          branch_id: string | null;
          cancel_cutoff_hours: number;
          cancel_refund_percent: number;
          created_at: string;
          created_by: string | null;
          deposit_type: string;
          deposit_value: number;
          id: string;
          late_cancel_refund_percent: number;
          max_advance_days: number;
          max_reschedules: number;
          min_advance_min: number;
          no_show_refund_percent: number;
          online_booking: boolean;
          reminder_hours: number;
          reschedule_cutoff_hours: number;
          slot_interval_min: number;
          superseded_at: string | null;
          superseded_by: string | null;
          tenant_id: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          branch_id?: string | null;
          cancel_cutoff_hours: number;
          cancel_refund_percent?: number;
          created_at?: string;
          created_by?: string | null;
          deposit_type?: string;
          deposit_value?: number;
          id?: string;
          late_cancel_refund_percent?: number;
          max_advance_days: number;
          max_reschedules: number;
          min_advance_min: number;
          no_show_refund_percent?: number;
          online_booking?: boolean;
          reminder_hours?: number;
          reschedule_cutoff_hours: number;
          slot_interval_min: number;
          superseded_at?: string | null;
          superseded_by?: string | null;
          tenant_id: string;
          version: number;
        };
        Update: {
          branch_id?: string | null;
          cancel_cutoff_hours?: number;
          cancel_refund_percent?: number;
          created_at?: string;
          created_by?: string | null;
          deposit_type?: string;
          deposit_value?: number;
          id?: string;
          late_cancel_refund_percent?: number;
          max_advance_days?: number;
          max_reschedules?: number;
          min_advance_min?: number;
          no_show_refund_percent?: number;
          online_booking?: boolean;
          reminder_hours?: number;
          reschedule_cutoff_hours?: number;
          slot_interval_min?: number;
          superseded_at?: string | null;
          superseded_by?: string | null;
          tenant_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "booking_policies_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "booking_policies_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      clinic_patient_counters: {
        Row: {
          last_number: number;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          last_number: number;
          tenant_id: string;
        };
        Update: {
          last_number?: number;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "clinic_patient_counters_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      clinic_patients: {
        Row: {
          blood_group: string | null;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          emergency_contact_name: string | null;
          emergency_contact_phone: string | null;
          emergency_contact_relation: string | null;
          patient_number: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          blood_group?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          emergency_contact_name?: string | null;
          emergency_contact_phone?: string | null;
          emergency_contact_relation?: string | null;
          patient_number: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          blood_group?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          emergency_contact_name?: string | null;
          emergency_contact_phone?: string | null;
          emergency_contact_relation?: string | null;
          patient_number?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "clinic_patients_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: true;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "clinic_patients_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      commission_entries: {
        Row: {
          amount: number;
          base: number;
          branch_id: string;
          created_at: string;
          created_by: string | null;
          entry: string;
          entry_date: string;
          id: string;
          invoice_id: string;
          invoice_item_id: string;
          rate: number;
          rate_type: string;
          reverses_id: string | null;
          staff_id: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          base: number;
          branch_id: string;
          created_at?: string;
          created_by?: string | null;
          entry: string;
          entry_date: string;
          id?: string;
          invoice_id: string;
          invoice_item_id: string;
          rate: number;
          rate_type: string;
          reverses_id?: string | null;
          staff_id: string;
          tenant_id: string;
        };
        Update: {
          amount?: number;
          base?: number;
          branch_id?: string;
          created_at?: string;
          created_by?: string | null;
          entry?: string;
          entry_date?: string;
          id?: string;
          invoice_id?: string;
          invoice_item_id?: string;
          rate?: number;
          rate_type?: string;
          reverses_id?: string | null;
          staff_id?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commission_entries_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_entries_invoice_fkey";
            columns: ["tenant_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_entries_invoice_item_fkey";
            columns: ["tenant_id", "invoice_item_id"];
            isOneToOne: false;
            referencedRelation: "invoice_items";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_entries_reverses_fkey";
            columns: ["tenant_id", "reverses_id"];
            isOneToOne: true;
            referencedRelation: "commission_entries";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_entries_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_entries_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      commission_rules: {
        Row: {
          applies_to: string;
          category_id: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          rate: number;
          rate_type: string;
          service_id: string | null;
          staff_id: string | null;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          applies_to: string;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          rate: number;
          rate_type: string;
          service_id?: string | null;
          staff_id?: string | null;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          applies_to?: string;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          rate?: number;
          rate_type?: string;
          service_id?: string | null;
          staff_id?: string | null;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "commission_rules_category_fkey";
            columns: ["tenant_id", "category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_rules_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_rules_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "commission_rules_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      consultation_types: {
        Row: {
          created_at: string;
          created_by: string | null;
          kind: string;
          service_id: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          kind: string;
          service_id: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          kind?: string;
          service_id?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "consultation_types_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: true;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "consultation_types_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_consent_events: {
        Row: {
          customer_id: string;
          granted: boolean;
          id: string;
          purpose: string;
          recorded_at: string;
          recorded_by: string | null;
          source: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          customer_id: string;
          granted: boolean;
          id?: string;
          purpose: string;
          recorded_at?: string;
          recorded_by?: string | null;
          source: string;
          tenant_id: string;
        };
        Update: {
          customer_id?: string;
          granted?: boolean;
          id?: string;
          purpose?: string;
          recorded_at?: string;
          recorded_by?: string | null;
          source?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_consent_events_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_consent_events_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_consent_links: {
        Row: {
          created_at: string;
          customer_id: string;
          expires_at: string;
          id: string;
          tenant_id: string;
          token_hash: string;
          used_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          customer_id: string;
          expires_at: string;
          id?: string;
          tenant_id: string;
          token_hash: string;
          used_at?: string | null;
        };
        Update: {
          created_at?: string;
          customer_id?: string;
          expires_at?: string;
          id?: string;
          tenant_id?: string;
          token_hash?: string;
          used_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_consent_links_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_consent_links_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_contacts: {
        Row: {
          author_name: string | null;
          channel: string;
          contacted_at: string;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          deleted_at: string | null;
          deleted_by: string | null;
          direction: string;
          id: string;
          note: string | null;
          outcome: string | null;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          author_name?: string | null;
          channel: string;
          contacted_at?: string;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          deleted_at?: string | null;
          deleted_by?: string | null;
          direction?: string;
          id?: string;
          note?: string | null;
          outcome?: string | null;
          tenant_id: string;
        };
        Update: {
          author_name?: string | null;
          channel?: string;
          contacted_at?: string;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          deleted_at?: string | null;
          deleted_by?: string | null;
          direction?: string;
          id?: string;
          note?: string | null;
          outcome?: string | null;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_contacts_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_contacts_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_group_members: {
        Row: {
          created_at: string;
          created_by: string | null;
          customer_id: string;
          group_id: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          group_id: string;
          tenant_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          group_id?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_group_members_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_group_members_group_fkey";
            columns: ["tenant_id", "group_id"];
            isOneToOne: false;
            referencedRelation: "customer_groups";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_group_members_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_groups: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          name: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          name: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          name?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_groups_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_login_codes: {
        Row: {
          attempts: number;
          channel: string | null;
          code_hash: string | null;
          consumed_at: string | null;
          created_at: string;
          customer_id: string | null;
          expires_at: string;
          id: string;
          phone_e164: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          channel?: string | null;
          code_hash?: string | null;
          consumed_at?: string | null;
          created_at?: string;
          customer_id?: string | null;
          expires_at: string;
          id?: string;
          phone_e164: string;
          tenant_id: string;
        };
        Update: {
          attempts?: number;
          channel?: string | null;
          code_hash?: string | null;
          consumed_at?: string | null;
          created_at?: string;
          customer_id?: string | null;
          expires_at?: string;
          id?: string;
          phone_e164?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_login_codes_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_login_codes_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_membership_services: {
        Row: {
          customer_membership_id: string;
          position: number;
          service_id: string;
          sessions: number;
          tenant_id: string;
          used: number;
        };
        ComputedFields: never;
        Insert: {
          customer_membership_id: string;
          position: number;
          service_id: string;
          sessions: number;
          tenant_id: string;
          used?: number;
        };
        Update: {
          customer_membership_id?: string;
          position?: number;
          service_id?: string;
          sessions?: number;
          tenant_id?: string;
          used?: number;
        };
        Relationships: [
          {
            foreignKeyName: "customer_membership_services_membership_fkey";
            columns: ["tenant_id", "customer_membership_id"];
            isOneToOne: false;
            referencedRelation: "customer_memberships";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_membership_services_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_membership_services_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_memberships: {
        Row: {
          balance: number | null;
          created_at: string;
          credit: number | null;
          customer_id: string;
          expires_on: string;
          id: string;
          invoice_id: string;
          invoice_item_id: string;
          kind: string;
          membership_id: string;
          name: string;
          starts_on: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          balance?: number | null;
          created_at?: string;
          credit?: number | null;
          customer_id: string;
          expires_on: string;
          id?: string;
          invoice_id: string;
          invoice_item_id: string;
          kind: string;
          membership_id: string;
          name: string;
          starts_on: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          balance?: number | null;
          created_at?: string;
          credit?: number | null;
          customer_id?: string;
          expires_on?: string;
          id?: string;
          invoice_id?: string;
          invoice_item_id?: string;
          kind?: string;
          membership_id?: string;
          name?: string;
          starts_on?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_memberships_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_memberships_invoice_fkey";
            columns: ["tenant_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_memberships_invoice_item_fkey";
            columns: ["tenant_id", "invoice_item_id"];
            isOneToOne: true;
            referencedRelation: "invoice_items";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_memberships_membership_fkey";
            columns: ["tenant_id", "membership_id"];
            isOneToOne: false;
            referencedRelation: "memberships";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_memberships_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_notes: {
        Row: {
          author_name: string | null;
          body: string;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          deleted_at: string | null;
          deleted_by: string | null;
          id: string;
          is_pinned: boolean;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          author_name?: string | null;
          body: string;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          deleted_at?: string | null;
          deleted_by?: string | null;
          id?: string;
          is_pinned?: boolean;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          author_name?: string | null;
          body?: string;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          deleted_at?: string | null;
          deleted_by?: string | null;
          id?: string;
          is_pinned?: boolean;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_notes_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_notes_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_reminder_settings: {
        Row: {
          anniversary_enabled: boolean;
          birthday_enabled: boolean;
          last_run_on: string | null;
          revisit_after_days: number;
          revisit_enabled: boolean;
          send_hour: number;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          anniversary_enabled?: boolean;
          birthday_enabled?: boolean;
          last_run_on?: string | null;
          revisit_after_days?: number;
          revisit_enabled?: boolean;
          send_hour?: number;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          anniversary_enabled?: boolean;
          birthday_enabled?: boolean;
          last_run_on?: string | null;
          revisit_after_days?: number;
          revisit_enabled?: boolean;
          send_hour?: number;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_reminder_settings_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_sessions: {
        Row: {
          created_at: string;
          customer_id: string;
          expires_at: string;
          id: string;
          last_seen_at: string;
          revoked_at: string | null;
          tenant_id: string;
          token_hash: string;
          user_agent: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          customer_id: string;
          expires_at: string;
          id?: string;
          last_seen_at?: string;
          revoked_at?: string | null;
          tenant_id: string;
          token_hash: string;
          user_agent?: string | null;
        };
        Update: {
          created_at?: string;
          customer_id?: string;
          expires_at?: string;
          id?: string;
          last_seen_at?: string;
          revoked_at?: string | null;
          tenant_id?: string;
          token_hash?: string;
          user_agent?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_sessions_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_sessions_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_tags: {
        Row: {
          created_at: string;
          created_by: string | null;
          customer_id: string;
          tag_id: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          tag_id: string;
          tenant_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          tag_id?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_tags_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_tags_tag_fkey";
            columns: ["tenant_id", "tag_id"];
            isOneToOne: false;
            referencedRelation: "tags";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "customer_tags_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      customers: {
        Row: {
          address: NonNullable<Json>;
          anniversary: string | null;
          code: string | null;
          consent_at: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
          dob: string | null;
          email: string | null;
          full_name: string;
          gender: string | null;
          id: string;
          marketing_consent: boolean;
          marketing_consent_source: string | null;
          notes: string | null;
          phone_e164: string | null;
          source: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          address?: NonNullable<Json>;
          anniversary?: string | null;
          code?: string | null;
          consent_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          dob?: string | null;
          email?: string | null;
          full_name: string;
          gender?: string | null;
          id?: string;
          marketing_consent?: boolean;
          marketing_consent_source?: string | null;
          notes?: string | null;
          phone_e164?: string | null;
          source?: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          address?: NonNullable<Json>;
          anniversary?: string | null;
          code?: string | null;
          consent_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          dob?: string | null;
          email?: string | null;
          full_name?: string;
          gender?: string | null;
          id?: string;
          marketing_consent?: boolean;
          marketing_consent_source?: string | null;
          notes?: string | null;
          phone_e164?: string | null;
          source?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customers_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      daily_appointment_summary: {
        Row: {
          booked: number;
          branch_id: string;
          cancelled: number;
          completed: number;
          day: string;
          no_shows: number;
          online: number;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          booked?: number;
          branch_id: string;
          cancelled?: number;
          completed?: number;
          day: string;
          no_shows?: number;
          online?: number;
          tenant_id: string;
        };
        Update: {
          booked?: number;
          branch_id?: string;
          cancelled?: number;
          completed?: number;
          day?: string;
          no_shows?: number;
          online?: number;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "daily_appointment_summary_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      daily_customer_summary: {
        Row: {
          branch_id: string;
          customer_id: string;
          day: string;
          invoices: number;
          spent: number;
          tenant_id: string;
          visits: number;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          customer_id: string;
          day: string;
          invoices?: number;
          spent?: number;
          tenant_id: string;
          visits?: number;
        };
        Update: {
          branch_id?: string;
          customer_id?: string;
          day?: string;
          invoices?: number;
          spent?: number;
          tenant_id?: string;
          visits?: number;
        };
        Relationships: [
          {
            foreignKeyName: "daily_customer_summary_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "daily_customer_summary_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      daily_payment_summary: {
        Row: {
          amount: number;
          branch_id: string;
          day: string;
          method: string;
          payments: number;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount?: number;
          branch_id: string;
          day: string;
          method: string;
          payments?: number;
          tenant_id: string;
        };
        Update: {
          amount?: number;
          branch_id?: string;
          day?: string;
          method?: string;
          payments?: number;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "daily_payment_summary_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      daily_sales_summary: {
        Row: {
          branch_id: string;
          cancelled: number;
          cancelled_amount: number;
          day: string;
          discount: number;
          due: number;
          invoiced: number;
          invoices: number;
          tax: number;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          cancelled?: number;
          cancelled_amount?: number;
          day: string;
          discount?: number;
          due?: number;
          invoiced?: number;
          invoices?: number;
          tax?: number;
          tenant_id: string;
        };
        Update: {
          branch_id?: string;
          cancelled?: number;
          cancelled_amount?: number;
          day?: string;
          discount?: number;
          due?: number;
          invoiced?: number;
          invoices?: number;
          tax?: number;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "daily_sales_summary_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      data_requests: {
        Row: {
          attempts: number;
          cancelled_at: string | null;
          cancelled_by: string | null;
          completed_at: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          last_error: string | null;
          locked_until: string | null;
          parts: NonNullable<Json>;
          progress: NonNullable<Json>;
          reason: string | null;
          reminded_at: string | null;
          requested_at: string;
          requested_by: string | null;
          retain_until: string | null;
          scheduled_for: string | null;
          started_at: string | null;
          status: string;
          summary: NonNullable<Json>;
          tenant_id: string;
          type: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          completed_at?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          last_error?: string | null;
          locked_until?: string | null;
          parts?: NonNullable<Json>;
          progress?: NonNullable<Json>;
          reason?: string | null;
          reminded_at?: string | null;
          requested_at?: string;
          requested_by?: string | null;
          retain_until?: string | null;
          scheduled_for?: string | null;
          started_at?: string | null;
          status?: string;
          summary?: NonNullable<Json>;
          tenant_id: string;
          type: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          completed_at?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          last_error?: string | null;
          locked_until?: string | null;
          parts?: NonNullable<Json>;
          progress?: NonNullable<Json>;
          reason?: string | null;
          reminded_at?: string | null;
          requested_at?: string;
          requested_by?: string | null;
          retain_until?: string | null;
          scheduled_for?: string | null;
          started_at?: string | null;
          status?: string;
          summary?: NonNullable<Json>;
          tenant_id?: string;
          type?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "data_requests_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      discount_approval_codes: {
        Row: {
          branch_id: string;
          code_hash: string;
          created_at: string;
          created_by: string;
          expires_at: string;
          id: string;
          invoice_id: string | null;
          max_percent: number;
          tenant_id: string;
          used_at: string | null;
          used_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          code_hash: string;
          created_at?: string;
          created_by: string;
          expires_at: string;
          id?: string;
          invoice_id?: string | null;
          max_percent: number;
          tenant_id: string;
          used_at?: string | null;
          used_by?: string | null;
        };
        Update: {
          branch_id?: string;
          code_hash?: string;
          created_at?: string;
          created_by?: string;
          expires_at?: string;
          id?: string;
          invoice_id?: string | null;
          max_percent?: number;
          tenant_id?: string;
          used_at?: string | null;
          used_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "discount_approval_codes_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "discount_approval_codes_invoice_fkey";
            columns: ["tenant_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "discount_approval_codes_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      document_sequences: {
        Row: {
          branch_id: string;
          created_at: string;
          doc_type: string;
          financial_year: string;
          next_value: number;
          padding: number;
          prefix: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          created_at?: string;
          doc_type: string;
          financial_year: string;
          next_value?: number;
          padding?: number;
          prefix?: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          branch_id?: string;
          created_at?: string;
          doc_type?: string;
          financial_year?: string;
          next_value?: number;
          padding?: number;
          prefix?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "document_sequences_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      document_series: {
        Row: {
          branch_id: string;
          created_at: string;
          doc_type: string;
          include_fy: boolean;
          padding: number;
          prefix: string;
          reset_yearly: boolean;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          created_at?: string;
          doc_type: string;
          include_fy?: boolean;
          padding?: number;
          prefix: string;
          reset_yearly?: boolean;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          branch_id?: string;
          created_at?: string;
          doc_type?: string;
          include_fy?: boolean;
          padding?: number;
          prefix?: string;
          reset_yearly?: boolean;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "document_series_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      feedback_settings: {
        Row: {
          delay_hours: number;
          is_enabled: boolean;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          delay_hours?: number;
          is_enabled?: boolean;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          delay_hours?: number;
          is_enabled?: boolean;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "feedback_settings_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      files: {
        Row: {
          bucket: string;
          checksum: string | null;
          created_at: string;
          deleted_at: string | null;
          entity_id: string | null;
          entity_type: string | null;
          id: string;
          mime: string;
          original_name: string | null;
          path: string;
          purpose: string | null;
          size_bytes: number;
          tenant_id: string | null;
          uploaded_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          bucket: string;
          checksum?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          entity_id?: string | null;
          entity_type?: string | null;
          id?: string;
          mime: string;
          original_name?: string | null;
          path: string;
          purpose?: string | null;
          size_bytes: number;
          tenant_id?: string | null;
          uploaded_by?: string | null;
        };
        Update: {
          bucket?: string;
          checksum?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          entity_id?: string | null;
          entity_type?: string | null;
          id?: string;
          mime?: string;
          original_name?: string | null;
          path?: string;
          purpose?: string | null;
          size_bytes?: number;
          tenant_id?: string | null;
          uploaded_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "files_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      follow_ups: {
        Row: {
          assigned_to: string;
          closed_at: string | null;
          closed_by: string | null;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          due_at: string;
          id: string;
          note: string;
          notification_id: string | null;
          status: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          assigned_to: string;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          due_at: string;
          id?: string;
          note: string;
          notification_id?: string | null;
          status?: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          assigned_to?: string;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          due_at?: string;
          id?: string;
          note?: string;
          notification_id?: string | null;
          status?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "follow_ups_assignee_fkey";
            columns: ["tenant_id", "assigned_to"];
            isOneToOne: false;
            referencedRelation: "tenant_users";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "follow_ups_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "follow_ups_notification_fkey";
            columns: ["tenant_id", "notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "follow_ups_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      goods_receipt_items: {
        Row: {
          amount: number;
          goods_receipt_id: string;
          id: string;
          purchase_order_item_id: string | null;
          quantity: number;
          sort: number;
          tenant_id: string;
          unit_cost: number;
          variant_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          goods_receipt_id: string;
          id?: string;
          purchase_order_item_id?: string | null;
          quantity: number;
          sort: number;
          tenant_id: string;
          unit_cost: number;
          variant_id: string;
        };
        Update: {
          amount?: number;
          goods_receipt_id?: string;
          id?: string;
          purchase_order_item_id?: string | null;
          quantity?: number;
          sort?: number;
          tenant_id?: string;
          unit_cost?: number;
          variant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "goods_receipt_items_order_item_fkey";
            columns: ["tenant_id", "purchase_order_item_id"];
            isOneToOne: false;
            referencedRelation: "purchase_order_items";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "goods_receipt_items_receipt_fkey";
            columns: ["tenant_id", "goods_receipt_id"];
            isOneToOne: false;
            referencedRelation: "goods_receipts";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "goods_receipt_items_variant_fkey";
            columns: ["tenant_id", "variant_id"];
            isOneToOne: false;
            referencedRelation: "product_variants";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      goods_receipts: {
        Row: {
          branch_id: string;
          created_at: string;
          created_by: string | null;
          financial_year: string;
          grn_number: string;
          id: string;
          notes: string | null;
          purchase_order_id: string | null;
          received_date: string;
          subtotal: number;
          supplier_id: string;
          supplier_ref: string | null;
          tenant_id: string;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          created_at?: string;
          created_by?: string | null;
          financial_year: string;
          grn_number: string;
          id?: string;
          notes?: string | null;
          purchase_order_id?: string | null;
          received_date: string;
          subtotal?: number;
          supplier_id: string;
          supplier_ref?: string | null;
          tenant_id: string;
          warehouse_id: string;
        };
        Update: {
          branch_id?: string;
          created_at?: string;
          created_by?: string | null;
          financial_year?: string;
          grn_number?: string;
          id?: string;
          notes?: string | null;
          purchase_order_id?: string | null;
          received_date?: string;
          subtotal?: number;
          supplier_id?: string;
          supplier_ref?: string | null;
          tenant_id?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "goods_receipts_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "goods_receipts_purchase_order_fkey";
            columns: ["tenant_id", "purchase_order_id"];
            isOneToOne: false;
            referencedRelation: "purchase_orders";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "goods_receipts_supplier_fkey";
            columns: ["tenant_id", "supplier_id"];
            isOneToOne: false;
            referencedRelation: "suppliers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "goods_receipts_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "goods_receipts_warehouse_fkey";
            columns: ["tenant_id", "warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      holidays: {
        Row: {
          branch_id: string | null;
          created_at: string;
          created_by: string | null;
          end_time: string | null;
          holiday_date: string;
          id: string;
          is_full_day: boolean;
          name: string;
          start_time: string | null;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          branch_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          end_time?: string | null;
          holiday_date: string;
          id?: string;
          is_full_day?: boolean;
          name: string;
          start_time?: string | null;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          branch_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          end_time?: string | null;
          holiday_date?: string;
          id?: string;
          is_full_day?: boolean;
          name?: string;
          start_time?: string | null;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "holidays_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "holidays_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      idempotency_keys: {
        Row: {
          created_at: string;
          expires_at: string;
          key: string;
          request_hash: string;
          resource: string;
          response: Json | null;
          response_status: number | null;
          status: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          expires_at?: string;
          key: string;
          request_hash: string;
          resource: string;
          response?: Json | null;
          response_status?: number | null;
          status?: string;
          tenant_id: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string;
          key?: string;
          request_hash?: string;
          resource?: string;
          response?: Json | null;
          response_status?: number | null;
          status?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "idempotency_keys_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      import_jobs: {
        Row: {
          completed_at: string | null;
          created_at: string;
          created_by: string | null;
          entity: string;
          errors: NonNullable<Json>;
          file_name: string | null;
          id: string;
          problem_count: number;
          ready_count: number;
          rows: Json | null;
          rows_failed: number;
          rows_succeeded: number;
          rows_total: number;
          status: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          entity: string;
          errors?: NonNullable<Json>;
          file_name?: string | null;
          id?: string;
          problem_count?: never;
          ready_count?: never;
          rows?: Json | null;
          rows_failed?: number;
          rows_succeeded?: number;
          rows_total: number;
          status?: string;
          tenant_id: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          entity?: string;
          errors?: NonNullable<Json>;
          file_name?: string | null;
          id?: string;
          problem_count?: never;
          ready_count?: never;
          rows?: Json | null;
          rows_failed?: number;
          rows_succeeded?: number;
          rows_total?: number;
          status?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "import_jobs_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      in_app_notifications: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          link: string | null;
          notification_id: string | null;
          read_at: string | null;
          tenant_id: string;
          title: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          created_at?: string;
          id?: string;
          link?: string | null;
          notification_id?: string | null;
          read_at?: string | null;
          tenant_id: string;
          title: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          link?: string | null;
          notification_id?: string | null;
          read_at?: string | null;
          tenant_id?: string;
          title?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "in_app_notifications_notification_fkey";
            columns: ["tenant_id", "notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "in_app_notifications_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      inventory_transactions: {
        Row: {
          balance_after: number;
          created_at: string;
          created_by: string | null;
          id: string;
          note: string | null;
          occurred_at: string;
          qty_in: number;
          qty_out: number;
          seq: number;
          source_id: string | null;
          source_type: string | null;
          tenant_id: string;
          txn_type: string;
          unit_cost: number;
          variant_id: string;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          balance_after: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          note?: string | null;
          occurred_at?: string;
          qty_in?: number;
          qty_out?: number;
          seq?: never;
          source_id?: string | null;
          source_type?: string | null;
          tenant_id: string;
          txn_type: string;
          unit_cost?: number;
          variant_id: string;
          warehouse_id: string;
        };
        Update: {
          balance_after?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          note?: string | null;
          occurred_at?: string;
          qty_in?: number;
          qty_out?: number;
          seq?: never;
          source_id?: string | null;
          source_type?: string | null;
          tenant_id?: string;
          txn_type?: string;
          unit_cost?: number;
          variant_id?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inventory_transactions_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inventory_transactions_variant_fkey";
            columns: ["tenant_id", "variant_id"];
            isOneToOne: false;
            referencedRelation: "product_variants";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "inventory_transactions_warehouse_fkey";
            columns: ["tenant_id", "warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      invitations: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          all_branches: boolean;
          branch_ids: string[];
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          invited_by: string | null;
          last_sent_at: string;
          revoked_at: string | null;
          revoked_by: string | null;
          role_ids: string[];
          send_count: number;
          status: string;
          tenant_id: string;
          token_hash: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          all_branches?: boolean;
          branch_ids?: string[];
          created_at?: string;
          email: string;
          expires_at?: string;
          id?: string;
          invited_by?: string | null;
          last_sent_at?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          role_ids?: string[];
          send_count?: number;
          status?: string;
          tenant_id: string;
          token_hash: string;
          updated_at?: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          all_branches?: boolean;
          branch_ids?: string[];
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          invited_by?: string | null;
          last_sent_at?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          role_ids?: string[];
          send_count?: number;
          status?: string;
          tenant_id?: string;
          token_hash?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invitations_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      invoice_items: {
        Row: {
          cess: number;
          cess_rate: number;
          cgst: number;
          created_at: string;
          description: string;
          discount: number;
          gross: number;
          hsn_sac: string | null;
          id: string;
          igst: number;
          invoice_id: string;
          item_id: string | null;
          item_type: string;
          line_total: number;
          membership_id: string | null;
          package_id: string | null;
          position: number;
          price_includes_tax: boolean;
          qty: number;
          sgst: number;
          staff_id: string | null;
          tax_rate: number;
          tax_rate_id: string | null;
          taxable_value: number;
          tenant_id: string;
          unit_price: number;
        };
        ComputedFields: never;
        Insert: {
          cess?: number;
          cess_rate?: number;
          cgst?: number;
          created_at?: string;
          description: string;
          discount?: number;
          gross: number;
          hsn_sac?: string | null;
          id?: string;
          igst?: number;
          invoice_id: string;
          item_id?: string | null;
          item_type: string;
          line_total: number;
          membership_id?: string | null;
          package_id?: string | null;
          position: number;
          price_includes_tax: boolean;
          qty: number;
          sgst?: number;
          staff_id?: string | null;
          tax_rate?: number;
          tax_rate_id?: string | null;
          taxable_value: number;
          tenant_id: string;
          unit_price: number;
        };
        Update: {
          cess?: number;
          cess_rate?: number;
          cgst?: number;
          created_at?: string;
          description?: string;
          discount?: number;
          gross?: number;
          hsn_sac?: string | null;
          id?: string;
          igst?: number;
          invoice_id?: string;
          item_id?: string | null;
          item_type?: string;
          line_total?: number;
          membership_id?: string | null;
          package_id?: string | null;
          position?: number;
          price_includes_tax?: boolean;
          qty?: number;
          sgst?: number;
          staff_id?: string | null;
          tax_rate?: number;
          tax_rate_id?: string | null;
          taxable_value?: number;
          tenant_id?: string;
          unit_price?: number;
        };
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_fkey";
            columns: ["tenant_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "invoice_items_membership_fkey";
            columns: ["tenant_id", "membership_id"];
            isOneToOne: false;
            referencedRelation: "memberships";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "invoice_items_package_fkey";
            columns: ["tenant_id", "package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "invoice_items_service_fkey";
            columns: ["tenant_id", "item_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "invoice_items_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "invoice_items_tax_rate_fkey";
            columns: ["tenant_id", "tax_rate_id"];
            isOneToOne: false;
            referencedRelation: "tax_rates";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      invoices: {
        Row: {
          amount_paid: number;
          bill_to: NonNullable<Json>;
          branch_id: string;
          buyer_gstin: string | null;
          cancel_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          cess_total: number;
          cgst_total: number;
          created_at: string;
          created_by: string | null;
          currency: string;
          customer_id: string | null;
          discount_approved_by: string | null;
          discount_percent: number;
          discount_total: number;
          doc_type: string;
          financial_year: string;
          grand_total: number;
          id: string;
          idempotency_key: string | null;
          igst_total: number;
          invoice_date: string;
          invoice_discount: number;
          invoice_number: string;
          issued_at: string;
          notes: string | null;
          patient_number: string | null;
          place_of_supply: string | null;
          round_off: number;
          seller: NonNullable<Json>;
          sgst_total: number;
          source_id: string | null;
          source_type: string | null;
          status: string;
          subtotal: number;
          supply: string | null;
          tax_rounding: string;
          tax_total: number;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          amount_paid?: number;
          bill_to?: NonNullable<Json>;
          branch_id: string;
          buyer_gstin?: string | null;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          cess_total?: number;
          cgst_total?: number;
          created_at?: string;
          created_by?: string | null;
          currency: string;
          customer_id?: string | null;
          discount_approved_by?: string | null;
          discount_percent?: number;
          discount_total?: number;
          doc_type: string;
          financial_year: string;
          grand_total: number;
          id?: string;
          idempotency_key?: string | null;
          igst_total?: number;
          invoice_date: string;
          invoice_discount?: number;
          invoice_number: string;
          issued_at?: string;
          notes?: string | null;
          patient_number?: string | null;
          place_of_supply?: string | null;
          round_off?: number;
          seller?: NonNullable<Json>;
          sgst_total?: number;
          source_id?: string | null;
          source_type?: string | null;
          status?: string;
          subtotal: number;
          supply?: string | null;
          tax_rounding: string;
          tax_total?: number;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
          version?: number;
        };
        Update: {
          amount_paid?: number;
          bill_to?: NonNullable<Json>;
          branch_id?: string;
          buyer_gstin?: string | null;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          cess_total?: number;
          cgst_total?: number;
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          customer_id?: string | null;
          discount_approved_by?: string | null;
          discount_percent?: number;
          discount_total?: number;
          doc_type?: string;
          financial_year?: string;
          grand_total?: number;
          id?: string;
          idempotency_key?: string | null;
          igst_total?: number;
          invoice_date?: string;
          invoice_discount?: number;
          invoice_number?: string;
          issued_at?: string;
          notes?: string | null;
          patient_number?: string | null;
          place_of_supply?: string | null;
          round_off?: number;
          seller?: NonNullable<Json>;
          sgst_total?: number;
          source_id?: string | null;
          source_type?: string | null;
          status?: string;
          subtotal?: number;
          supply?: string | null;
          tax_rounding?: string;
          tax_total?: number;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "invoices_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "invoices_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      legal_acceptances: {
        Row: {
          accepted_at: string;
          document: string;
          id: string;
          source: string;
          user_id: string;
          version: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string;
          document: string;
          id?: string;
          source: string;
          user_id: string;
          version: string;
        };
        Update: {
          accepted_at?: string;
          document?: string;
          id?: string;
          source?: string;
          user_id?: string;
          version?: string;
        };
        Relationships: [];
      };
      membership_redemptions: {
        Row: {
          amount: number | null;
          branch_id: string;
          created_at: string;
          created_by: string | null;
          customer_membership_id: string;
          entry: string;
          id: string;
          invoice_id: string;
          invoice_item_id: string | null;
          payment_id: string | null;
          restores_id: string | null;
          service_id: string | null;
          sessions: number | null;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount?: number | null;
          branch_id: string;
          created_at?: string;
          created_by?: string | null;
          customer_membership_id: string;
          entry: string;
          id?: string;
          invoice_id: string;
          invoice_item_id?: string | null;
          payment_id?: string | null;
          restores_id?: string | null;
          service_id?: string | null;
          sessions?: number | null;
          tenant_id: string;
        };
        Update: {
          amount?: number | null;
          branch_id?: string;
          created_at?: string;
          created_by?: string | null;
          customer_membership_id?: string;
          entry?: string;
          id?: string;
          invoice_id?: string;
          invoice_item_id?: string | null;
          payment_id?: string | null;
          restores_id?: string | null;
          service_id?: string | null;
          sessions?: number | null;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "membership_redemptions_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_redemptions_invoice_fkey";
            columns: ["tenant_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_redemptions_invoice_item_fkey";
            columns: ["tenant_id", "invoice_item_id"];
            isOneToOne: false;
            referencedRelation: "invoice_items";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_redemptions_membership_fkey";
            columns: ["tenant_id", "customer_membership_id"];
            isOneToOne: false;
            referencedRelation: "customer_memberships";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_redemptions_payment_fkey";
            columns: ["tenant_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_redemptions_restores_fkey";
            columns: ["tenant_id", "restores_id"];
            isOneToOne: true;
            referencedRelation: "membership_redemptions";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_redemptions_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_redemptions_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      membership_services: {
        Row: {
          membership_id: string;
          position: number;
          service_id: string;
          sessions: number;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          membership_id: string;
          position: number;
          service_id: string;
          sessions: number;
          tenant_id: string;
        };
        Update: {
          membership_id?: string;
          position?: number;
          service_id?: string;
          sessions?: number;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "membership_services_membership_fkey";
            columns: ["tenant_id", "membership_id"];
            isOneToOne: false;
            referencedRelation: "memberships";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_services_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "membership_services_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      memberships: {
        Row: {
          created_at: string;
          created_by: string | null;
          credit: number | null;
          deleted_at: string | null;
          description: string | null;
          id: string;
          is_active: boolean;
          kind: string;
          name: string;
          price: number;
          price_includes_tax: boolean | null;
          sac_code: string | null;
          tax_rate_id: string | null;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
          validity_days: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          credit?: number | null;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          kind: string;
          name: string;
          price: number;
          price_includes_tax?: boolean | null;
          sac_code?: string | null;
          tax_rate_id?: string | null;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
          validity_days: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          credit?: number | null;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          kind?: string;
          name?: string;
          price?: number;
          price_includes_tax?: boolean | null;
          sac_code?: string | null;
          tax_rate_id?: string | null;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
          validity_days?: number;
        };
        Relationships: [
          {
            foreignKeyName: "memberships_tax_rate_fkey";
            columns: ["tenant_id", "tax_rate_id"];
            isOneToOne: false;
            referencedRelation: "tax_rates";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "memberships_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      messaging_credit_entries: {
        Row: {
          amount: number;
          balance_after: number;
          channel: string;
          created_at: string;
          created_by: string | null;
          id: string;
          kind: string;
          notification_id: string | null;
          reason: string | null;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          balance_after: number;
          channel: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind: string;
          notification_id?: string | null;
          reason?: string | null;
          tenant_id: string;
        };
        Update: {
          amount?: number;
          balance_after?: number;
          channel?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind?: string;
          notification_id?: string | null;
          reason?: string | null;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messaging_credit_entries_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      messaging_credits: {
        Row: {
          balance: number;
          channel: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          balance?: number;
          channel: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          balance?: number;
          channel?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messaging_credits_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_logs: {
        Row: {
          detail: string | null;
          id: string;
          notification_id: string;
          occurred_at: string;
          status: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          detail?: string | null;
          id?: string;
          notification_id: string;
          occurred_at?: string;
          status: string;
          tenant_id: string;
        };
        Update: {
          detail?: string | null;
          id?: string;
          notification_id?: string;
          occurred_at?: string;
          status?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notification_logs_notification_fkey";
            columns: ["tenant_id", "notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "notification_logs_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_preferences: {
        Row: {
          channel: string;
          customer_id: string | null;
          enabled: boolean;
          event_key: string | null;
          id: string;
          source: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          channel: string;
          customer_id?: string | null;
          enabled: boolean;
          event_key?: string | null;
          id?: string;
          source: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id?: string | null;
        };
        Update: {
          channel?: string;
          customer_id?: string | null;
          enabled?: boolean;
          event_key?: string | null;
          id?: string;
          source?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "notification_preferences_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "notification_preferences_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_templates: {
        Row: {
          body: string;
          channel: string;
          created_at: string;
          event_key: string;
          id: string;
          is_active: boolean;
          locale: string;
          provider_template_id: string | null;
          subject: string;
          tenant_id: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          channel: string;
          created_at?: string;
          event_key: string;
          id?: string;
          is_active?: boolean;
          locale?: string;
          provider_template_id?: string | null;
          subject: string;
          tenant_id?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          body?: string;
          channel?: string;
          created_at?: string;
          event_key?: string;
          id?: string;
          is_active?: boolean;
          locale?: string;
          provider_template_id?: string | null;
          subject?: string;
          tenant_id?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "notification_templates_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          attempts: number;
          channel: string;
          charged_period: string | null;
          charged_to: string | null;
          created_at: string;
          customer_id: string | null;
          dedupe_key: string | null;
          event_key: string;
          id: string;
          last_error: string | null;
          locale: string;
          locked_until: string | null;
          max_attempts: number;
          payload: NonNullable<Json>;
          provider_message_id: string | null;
          recipient_email: string | null;
          recipient_phone: string | null;
          recipient_user_id: string | null;
          send_at: string;
          sent_at: string | null;
          status: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          channel: string;
          charged_period?: string | null;
          charged_to?: string | null;
          created_at?: string;
          customer_id?: string | null;
          dedupe_key?: string | null;
          event_key: string;
          id?: string;
          last_error?: string | null;
          locale?: string;
          locked_until?: string | null;
          max_attempts?: number;
          payload?: NonNullable<Json>;
          provider_message_id?: string | null;
          recipient_email?: string | null;
          recipient_phone?: string | null;
          recipient_user_id?: string | null;
          send_at?: string;
          sent_at?: string | null;
          status?: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          channel?: string;
          charged_period?: string | null;
          charged_to?: string | null;
          created_at?: string;
          customer_id?: string | null;
          dedupe_key?: string | null;
          event_key?: string;
          id?: string;
          last_error?: string | null;
          locale?: string;
          locked_until?: string | null;
          max_attempts?: number;
          payload?: NonNullable<Json>;
          provider_message_id?: string | null;
          recipient_email?: string | null;
          recipient_phone?: string | null;
          recipient_user_id?: string | null;
          send_at?: string;
          sent_at?: string | null;
          status?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      onboarding_progress: {
        Row: {
          completed_at: string | null;
          created_at: string;
          steps: NonNullable<Json>;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          steps?: NonNullable<Json>;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          steps?: NonNullable<Json>;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "onboarding_progress_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      outbox_events: {
        Row: {
          attempts: number;
          available_at: string;
          created_at: string;
          event_type: string;
          id: string;
          last_error: string | null;
          locked_until: string | null;
          max_attempts: number;
          payload: NonNullable<Json>;
          processed_at: string | null;
          status: string;
          tenant_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          available_at?: string;
          created_at?: string;
          event_type: string;
          id?: string;
          last_error?: string | null;
          locked_until?: string | null;
          max_attempts?: number;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          status?: string;
          tenant_id?: string | null;
        };
        Update: {
          attempts?: number;
          available_at?: string;
          created_at?: string;
          event_type?: string;
          id?: string;
          last_error?: string | null;
          locked_until?: string | null;
          max_attempts?: number;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          status?: string;
          tenant_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "outbox_events_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      package_items: {
        Row: {
          package_id: string;
          position: number;
          qty: number;
          service_id: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          package_id: string;
          position: number;
          qty?: number;
          service_id: string;
          tenant_id: string;
        };
        Update: {
          package_id?: string;
          position?: number;
          qty?: number;
          service_id?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "package_items_package_fkey";
            columns: ["tenant_id", "package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "package_items_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "package_items_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      packages: {
        Row: {
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          description: string | null;
          id: string;
          is_active: boolean;
          name: string;
          price: number;
          price_includes_tax: boolean | null;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          name: string;
          price: number;
          price_includes_tax?: boolean | null;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          name?: string;
          price?: number;
          price_includes_tax?: boolean | null;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "packages_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          amount: number;
          batch_id: string;
          branch_id: string;
          created_at: string;
          customer_id: string | null;
          customer_membership_id: string | null;
          id: string;
          idempotency_key: string | null;
          invoice_id: string;
          method: string;
          notes: string | null;
          provider: string;
          provider_payment_id: string | null;
          received_at: string;
          received_by: string | null;
          received_on: string;
          reference: string | null;
          reverse_reason: string | null;
          reversed_at: string | null;
          reversed_by: string | null;
          status: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          batch_id: string;
          branch_id: string;
          created_at?: string;
          customer_id?: string | null;
          customer_membership_id?: string | null;
          id?: string;
          idempotency_key?: string | null;
          invoice_id: string;
          method: string;
          notes?: string | null;
          provider?: string;
          provider_payment_id?: string | null;
          received_at?: string;
          received_by?: string | null;
          received_on: string;
          reference?: string | null;
          reverse_reason?: string | null;
          reversed_at?: string | null;
          reversed_by?: string | null;
          status?: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          batch_id?: string;
          branch_id?: string;
          created_at?: string;
          customer_id?: string | null;
          customer_membership_id?: string | null;
          id?: string;
          idempotency_key?: string | null;
          invoice_id?: string;
          method?: string;
          notes?: string | null;
          provider?: string;
          provider_payment_id?: string | null;
          received_at?: string;
          received_by?: string | null;
          received_on?: string;
          reference?: string | null;
          reverse_reason?: string | null;
          reversed_at?: string | null;
          reversed_by?: string | null;
          status?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payments_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "payments_customer_fkey";
            columns: ["tenant_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "payments_invoice_fkey";
            columns: ["tenant_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "payments_membership_fkey";
            columns: ["tenant_id", "customer_membership_id"];
            isOneToOne: false;
            referencedRelation: "customer_memberships";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "payments_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      product_categories: {
        Row: {
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          id: string;
          name: string;
          parent_id: string | null;
          sort: number;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          name: string;
          parent_id?: string | null;
          sort?: number;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          name?: string;
          parent_id?: string | null;
          sort?: number;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "product_categories_parent_fkey";
            columns: ["tenant_id", "parent_id"];
            isOneToOne: false;
            referencedRelation: "product_categories";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "product_categories_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      product_variants: {
        Row: {
          attributes: NonNullable<Json>;
          barcode: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          id: string;
          min_stock: number | null;
          mrp: number | null;
          product_id: string;
          purchase_price: number | null;
          reorder_qty: number | null;
          selling_price: number;
          sku: string;
          sort: number;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          attributes?: NonNullable<Json>;
          barcode?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          min_stock?: number | null;
          mrp?: number | null;
          product_id: string;
          purchase_price?: number | null;
          reorder_qty?: number | null;
          selling_price: number;
          sku: string;
          sort?: number;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          attributes?: NonNullable<Json>;
          barcode?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          min_stock?: number | null;
          mrp?: number | null;
          product_id?: string;
          purchase_price?: number | null;
          reorder_qty?: number | null;
          selling_price?: number;
          sku?: string;
          sort?: number;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "product_variants_product_fkey";
            columns: ["tenant_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "product_variants_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      products: {
        Row: {
          brand: string | null;
          category_id: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          description: string | null;
          hsn_code: string | null;
          id: string;
          name: string;
          price_includes_tax: boolean | null;
          tax_rate_id: string | null;
          tenant_id: string;
          unit: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          brand?: string | null;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          hsn_code?: string | null;
          id?: string;
          name: string;
          price_includes_tax?: boolean | null;
          tax_rate_id?: string | null;
          tenant_id: string;
          unit?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          brand?: string | null;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          hsn_code?: string | null;
          id?: string;
          name?: string;
          price_includes_tax?: boolean | null;
          tax_rate_id?: string | null;
          tenant_id?: string;
          unit?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "products_category_fkey";
            columns: ["tenant_id", "category_id"];
            isOneToOne: false;
            referencedRelation: "product_categories";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "products_tax_rate_fkey";
            columns: ["tenant_id", "tax_rate_id"];
            isOneToOne: false;
            referencedRelation: "tax_rates";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "products_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_file_id: string | null;
          created_at: string;
          full_name: string | null;
          locale: string | null;
          phone: string | null;
          timezone: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          avatar_file_id?: string | null;
          created_at?: string;
          full_name?: string | null;
          locale?: string | null;
          phone?: string | null;
          timezone?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          avatar_file_id?: string | null;
          created_at?: string;
          full_name?: string | null;
          locale?: string | null;
          phone?: string | null;
          timezone?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_avatar_file_fkey";
            columns: ["avatar_file_id"];
            isOneToOne: false;
            referencedRelation: "files";
            referencedColumns: ["id"];
          },
        ];
      };
      purchase_order_items: {
        Row: {
          amount: number;
          cess_rate: number;
          id: string;
          purchase_order_id: string;
          qty_received: number;
          quantity: number;
          sort: number;
          tax_amount: number;
          tax_rate: number;
          tax_rate_id: string | null;
          tenant_id: string;
          total: number;
          unit_cost: number;
          variant_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          cess_rate?: number;
          id?: string;
          purchase_order_id: string;
          qty_received?: number;
          quantity: number;
          sort: number;
          tax_amount?: number;
          tax_rate?: number;
          tax_rate_id?: string | null;
          tenant_id: string;
          total: number;
          unit_cost: number;
          variant_id: string;
        };
        Update: {
          amount?: number;
          cess_rate?: number;
          id?: string;
          purchase_order_id?: string;
          qty_received?: number;
          quantity?: number;
          sort?: number;
          tax_amount?: number;
          tax_rate?: number;
          tax_rate_id?: string | null;
          tenant_id?: string;
          total?: number;
          unit_cost?: number;
          variant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_order_items_order_fkey";
            columns: ["tenant_id", "purchase_order_id"];
            isOneToOne: false;
            referencedRelation: "purchase_orders";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "purchase_order_items_tax_rate_fkey";
            columns: ["tenant_id", "tax_rate_id"];
            isOneToOne: false;
            referencedRelation: "tax_rates";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "purchase_order_items_variant_fkey";
            columns: ["tenant_id", "variant_id"];
            isOneToOne: false;
            referencedRelation: "product_variants";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      purchase_orders: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          branch_id: string;
          cancel_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          cess_total: number;
          cgst_total: number;
          created_at: string;
          created_by: string | null;
          expected_date: string | null;
          financial_year: string;
          id: string;
          igst_total: number;
          notes: string | null;
          order_date: string;
          po_number: string;
          sgst_total: number;
          status: string;
          subtotal: number;
          supplier_id: string;
          supply: string | null;
          tax_total: number;
          tenant_id: string;
          total: number;
          updated_at: string;
          updated_by: string | null;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          branch_id: string;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          cess_total?: number;
          cgst_total?: number;
          created_at?: string;
          created_by?: string | null;
          expected_date?: string | null;
          financial_year: string;
          id?: string;
          igst_total?: number;
          notes?: string | null;
          order_date: string;
          po_number: string;
          sgst_total?: number;
          status?: string;
          subtotal?: number;
          supplier_id: string;
          supply?: string | null;
          tax_total?: number;
          tenant_id: string;
          total?: number;
          updated_at?: string;
          updated_by?: string | null;
          warehouse_id: string;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          branch_id?: string;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          cess_total?: number;
          cgst_total?: number;
          created_at?: string;
          created_by?: string | null;
          expected_date?: string | null;
          financial_year?: string;
          id?: string;
          igst_total?: number;
          notes?: string | null;
          order_date?: string;
          po_number?: string;
          sgst_total?: number;
          status?: string;
          subtotal?: number;
          supplier_id?: string;
          supply?: string | null;
          tax_total?: number;
          tenant_id?: string;
          total?: number;
          updated_at?: string;
          updated_by?: string | null;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_orders_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "purchase_orders_supplier_fkey";
            columns: ["tenant_id", "supplier_id"];
            isOneToOne: false;
            referencedRelation: "suppliers";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "purchase_orders_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "purchase_orders_warehouse_fkey";
            columns: ["tenant_id", "warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      resources: {
        Row: {
          branch_id: string;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          id: string;
          is_active: boolean;
          name: string;
          resource_type: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          is_active?: boolean;
          name: string;
          resource_type: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          branch_id?: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          is_active?: boolean;
          name?: string;
          resource_type?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "resources_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "resources_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      role_permissions: {
        Row: {
          created_at: string;
          created_by: string | null;
          permission_key: string;
          role_id: string;
          scope: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          permission_key: string;
          role_id: string;
          scope?: string;
          tenant_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          permission_key?: string;
          role_id?: string;
          scope?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "role_permissions_role_fkey";
            columns: ["tenant_id", "role_id"];
            isOneToOne: false;
            referencedRelation: "roles";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      roles: {
        Row: {
          created_at: string;
          created_by: string | null;
          description: string | null;
          id: string;
          is_locked: boolean;
          is_system: boolean;
          key: string;
          name: string;
          template_key: string | null;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          id?: string;
          is_locked?: boolean;
          is_system?: boolean;
          key: string;
          name: string;
          template_key?: string | null;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          id?: string;
          is_locked?: boolean;
          is_system?: boolean;
          key?: string;
          name?: string;
          template_key?: string | null;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "roles_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      service_branches: {
        Row: {
          branch_id: string;
          is_offered: boolean;
          price_override: number | null;
          service_id: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          is_offered?: boolean;
          price_override?: number | null;
          service_id: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          branch_id?: string;
          is_offered?: boolean;
          price_override?: number | null;
          service_id?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_branches_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "service_branches_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      service_categories: {
        Row: {
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          id: string;
          name: string;
          sort: number;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          name: string;
          sort?: number;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          name?: string;
          sort?: number;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_categories_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      service_resources: {
        Row: {
          created_at: string;
          created_by: string | null;
          resource_id: string;
          service_id: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          resource_id: string;
          service_id: string;
          tenant_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          resource_id?: string;
          service_id?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "service_resources_resource_fkey";
            columns: ["tenant_id", "resource_id"];
            isOneToOne: false;
            referencedRelation: "resources";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "service_resources_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "service_resources_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      services: {
        Row: {
          buffer_after_min: number;
          buffer_before_min: number;
          category_id: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          description: string | null;
          duration_min: number;
          id: string;
          is_online_bookable: boolean;
          name: string;
          price: number;
          price_includes_tax: boolean | null;
          sac_code: string | null;
          tax_rate_id: string | null;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          buffer_after_min?: number;
          buffer_before_min?: number;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          duration_min: number;
          id?: string;
          is_online_bookable?: boolean;
          name: string;
          price: number;
          price_includes_tax?: boolean | null;
          sac_code?: string | null;
          tax_rate_id?: string | null;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          buffer_after_min?: number;
          buffer_before_min?: number;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          duration_min?: number;
          id?: string;
          is_online_bookable?: boolean;
          name?: string;
          price?: number;
          price_includes_tax?: boolean | null;
          sac_code?: string | null;
          tax_rate_id?: string | null;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "services_category_fkey";
            columns: ["tenant_id", "category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "services_tax_rate_fkey";
            columns: ["tenant_id", "tax_rate_id"];
            isOneToOne: false;
            referencedRelation: "tax_rates";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "services_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      staff: {
        Row: {
          colour: string | null;
          created_at: string;
          created_by: string | null;
          designation: string | null;
          display_name: string;
          email: string | null;
          id: string;
          is_active: boolean;
          is_bookable: boolean;
          phone_e164: string | null;
          tenant_id: string;
          tenant_user_id: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          colour?: string | null;
          created_at?: string;
          created_by?: string | null;
          designation?: string | null;
          display_name: string;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          is_bookable?: boolean;
          phone_e164?: string | null;
          tenant_id: string;
          tenant_user_id?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          colour?: string | null;
          created_at?: string;
          created_by?: string | null;
          designation?: string | null;
          display_name?: string;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          is_bookable?: boolean;
          phone_e164?: string | null;
          tenant_id?: string;
          tenant_user_id?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "staff_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "staff_tenant_user_fkey";
            columns: ["tenant_id", "tenant_user_id"];
            isOneToOne: false;
            referencedRelation: "tenant_users";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      staff_availability: {
        Row: {
          branch_id: string;
          created_at: string;
          created_by: string | null;
          end_time: string;
          id: string;
          staff_id: string;
          start_time: string;
          tenant_id: string;
          weekday: number;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          created_at?: string;
          created_by?: string | null;
          end_time: string;
          id?: string;
          staff_id: string;
          start_time: string;
          tenant_id: string;
          weekday: number;
        };
        Update: {
          branch_id?: string;
          created_at?: string;
          created_by?: string | null;
          end_time?: string;
          id?: string;
          staff_id?: string;
          start_time?: string;
          tenant_id?: string;
          weekday?: number;
        };
        Relationships: [
          {
            foreignKeyName: "staff_availability_staff_branch_fkey";
            columns: ["tenant_id", "staff_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "staff_branches";
            referencedColumns: ["tenant_id", "staff_id", "branch_id"];
          },
          {
            foreignKeyName: "staff_availability_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      staff_branches: {
        Row: {
          branch_id: string;
          created_at: string;
          staff_id: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          created_at?: string;
          staff_id: string;
          tenant_id: string;
        };
        Update: {
          branch_id?: string;
          created_at?: string;
          staff_id?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "staff_branches_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "staff_branches_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      staff_breaks: {
        Row: {
          break_date: string | null;
          break_type: string;
          created_at: string;
          created_by: string | null;
          end_time: string;
          id: string;
          reason: string | null;
          staff_id: string;
          start_time: string;
          tenant_id: string;
          weekday: number | null;
        };
        ComputedFields: never;
        Insert: {
          break_date?: string | null;
          break_type: string;
          created_at?: string;
          created_by?: string | null;
          end_time: string;
          id?: string;
          reason?: string | null;
          staff_id: string;
          start_time: string;
          tenant_id: string;
          weekday?: number | null;
        };
        Update: {
          break_date?: string | null;
          break_type?: string;
          created_at?: string;
          created_by?: string | null;
          end_time?: string;
          id?: string;
          reason?: string | null;
          staff_id?: string;
          start_time?: string;
          tenant_id?: string;
          weekday?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "staff_breaks_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "staff_breaks_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      staff_leaves: {
        Row: {
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_note: string | null;
          end_at: string;
          id: string;
          leave_type: string;
          note: string | null;
          requested_by: string | null;
          staff_id: string;
          start_at: string;
          status: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          end_at: string;
          id?: string;
          leave_type: string;
          note?: string | null;
          requested_by?: string | null;
          staff_id: string;
          start_at: string;
          status?: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          end_at?: string;
          id?: string;
          leave_type?: string;
          note?: string | null;
          requested_by?: string | null;
          staff_id?: string;
          start_at?: string;
          status?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "staff_leaves_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "staff_leaves_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      staff_services: {
        Row: {
          created_at: string;
          created_by: string | null;
          duration_override: number | null;
          price_override: number | null;
          service_id: string;
          staff_id: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          duration_override?: number | null;
          price_override?: number | null;
          service_id: string;
          staff_id: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          duration_override?: number | null;
          price_override?: number | null;
          service_id?: string;
          staff_id?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "staff_services_service_fkey";
            columns: ["tenant_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "staff_services_staff_fkey";
            columns: ["tenant_id", "staff_id"];
            isOneToOne: false;
            referencedRelation: "staff";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "staff_services_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_balances: {
        Row: {
          avg_cost: number;
          qty_on_hand: number;
          qty_reserved: number;
          tenant_id: string;
          updated_at: string;
          variant_id: string;
          warehouse_id: string;
        };
        ComputedFields: never;
        Insert: {
          avg_cost?: number;
          qty_on_hand?: number;
          qty_reserved?: number;
          tenant_id: string;
          updated_at?: string;
          variant_id: string;
          warehouse_id: string;
        };
        Update: {
          avg_cost?: number;
          qty_on_hand?: number;
          qty_reserved?: number;
          tenant_id?: string;
          updated_at?: string;
          variant_id?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_balances_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_balances_variant_fkey";
            columns: ["tenant_id", "variant_id"];
            isOneToOne: false;
            referencedRelation: "product_variants";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "stock_balances_warehouse_fkey";
            columns: ["tenant_id", "warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      subscription_changes: {
        Row: {
          authorized_at: string | null;
          billing_cycle: string;
          created_at: string;
          created_by: string | null;
          currency: string;
          id: string;
          kind: string;
          lines: NonNullable<Json>;
          paid_at: string | null;
          plan_id: string;
          provider: string;
          provider_plan_id: string | null;
          provider_subscription_id: string | null;
          replaces_provider_subscription_id: string | null;
          starts_at: string | null;
          status: string;
          subscription_id: string | null;
          subtotal: number;
          tax_amount: number;
          tax_rate: number;
          tenant_id: string;
          total: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          authorized_at?: string | null;
          billing_cycle: string;
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          id?: string;
          kind?: string;
          lines: NonNullable<Json>;
          paid_at?: string | null;
          plan_id: string;
          provider?: string;
          provider_plan_id?: string | null;
          provider_subscription_id?: string | null;
          replaces_provider_subscription_id?: string | null;
          starts_at?: string | null;
          status?: string;
          subscription_id?: string | null;
          subtotal: number;
          tax_amount: number;
          tax_rate: number;
          tenant_id: string;
          total: number;
          updated_at?: string;
        };
        Update: {
          authorized_at?: string | null;
          billing_cycle?: string;
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          id?: string;
          kind?: string;
          lines?: NonNullable<Json>;
          paid_at?: string | null;
          plan_id?: string;
          provider?: string;
          provider_plan_id?: string | null;
          provider_subscription_id?: string | null;
          replaces_provider_subscription_id?: string | null;
          starts_at?: string | null;
          status?: string;
          subscription_id?: string | null;
          subtotal?: number;
          tax_amount?: number;
          tax_rate?: number;
          tenant_id?: string;
          total?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subscription_changes_subscription_fkey";
            columns: ["tenant_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_changes_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      subscription_events: {
        Row: {
          actor_id: string | null;
          created_at: string;
          event_type: string;
          from_status: string | null;
          id: string;
          payload: NonNullable<Json>;
          subscription_id: string;
          tenant_id: string;
          to_status: string | null;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          event_type: string;
          from_status?: string | null;
          id?: string;
          payload?: NonNullable<Json>;
          subscription_id: string;
          tenant_id: string;
          to_status?: string | null;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          event_type?: string;
          from_status?: string | null;
          id?: string;
          payload?: NonNullable<Json>;
          subscription_id?: string;
          tenant_id?: string;
          to_status?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "subscription_events_subscription_fkey";
            columns: ["tenant_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      subscription_invoices: {
        Row: {
          buyer: NonNullable<Json>;
          buyer_gstin: string | null;
          cgst: number;
          created_at: string;
          currency: string;
          financial_year: string;
          id: string;
          igst: number;
          invoice_id: string | null;
          issue_date: string;
          issued_at: string;
          kind: string;
          lines: NonNullable<Json>;
          number: string;
          payment_id: string;
          period_end: string | null;
          period_start: string | null;
          place_of_supply: string;
          refund_id: string | null;
          sac_code: string;
          seller: NonNullable<Json>;
          sequence: number;
          sgst: number;
          subtotal: number;
          supply: string;
          tax_rate: number;
          tax_total: number;
          tenant_id: string;
          total: number;
        };
        ComputedFields: never;
        Insert: {
          buyer: NonNullable<Json>;
          buyer_gstin?: string | null;
          cgst?: number;
          created_at?: string;
          currency: string;
          financial_year: string;
          id?: string;
          igst?: number;
          invoice_id?: string | null;
          issue_date: string;
          issued_at?: string;
          kind: string;
          lines: NonNullable<Json>;
          number: string;
          payment_id: string;
          period_end?: string | null;
          period_start?: string | null;
          place_of_supply: string;
          refund_id?: string | null;
          sac_code: string;
          seller: NonNullable<Json>;
          sequence: number;
          sgst?: number;
          subtotal: number;
          supply: string;
          tax_rate: number;
          tax_total: number;
          tenant_id: string;
          total: number;
        };
        Update: {
          buyer?: NonNullable<Json>;
          buyer_gstin?: string | null;
          cgst?: number;
          created_at?: string;
          currency?: string;
          financial_year?: string;
          id?: string;
          igst?: number;
          invoice_id?: string | null;
          issue_date?: string;
          issued_at?: string;
          kind?: string;
          lines?: NonNullable<Json>;
          number?: string;
          payment_id?: string;
          period_end?: string | null;
          period_start?: string | null;
          place_of_supply?: string;
          refund_id?: string | null;
          sac_code?: string;
          seller?: NonNullable<Json>;
          sequence?: number;
          sgst?: number;
          subtotal?: number;
          supply?: string;
          tax_rate?: number;
          tax_total?: number;
          tenant_id?: string;
          total?: number;
        };
        Relationships: [
          {
            foreignKeyName: "subscription_invoices_invoice_fkey";
            columns: ["tenant_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "subscription_invoices";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_invoices_payment_fkey";
            columns: ["tenant_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "subscription_payments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_invoices_refund_fkey";
            columns: ["tenant_id", "refund_id"];
            isOneToOne: false;
            referencedRelation: "subscription_refunds";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_invoices_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      subscription_items: {
        Row: {
          created_at: string;
          currency: string;
          id: string;
          item_type: string;
          quantity: number;
          ref_key: string;
          subscription_id: string;
          tenant_id: string;
          unit_amount: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          currency?: string;
          id?: string;
          item_type: string;
          quantity?: number;
          ref_key: string;
          subscription_id: string;
          tenant_id: string;
          unit_amount?: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          currency?: string;
          id?: string;
          item_type?: string;
          quantity?: number;
          ref_key?: string;
          subscription_id?: string;
          tenant_id?: string;
          unit_amount?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subscription_items_subscription_fkey";
            columns: ["tenant_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      subscription_payments: {
        Row: {
          amount: number;
          change_id: string | null;
          created_at: string;
          currency: string;
          id: string;
          method: string | null;
          paid_at: string;
          period_end: string | null;
          period_start: string | null;
          provider: string;
          provider_invoice_id: string | null;
          provider_payment_id: string;
          provider_subscription_id: string | null;
          subscription_id: string;
          tenant_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          change_id?: string | null;
          created_at?: string;
          currency: string;
          id?: string;
          method?: string | null;
          paid_at: string;
          period_end?: string | null;
          period_start?: string | null;
          provider: string;
          provider_invoice_id?: string | null;
          provider_payment_id: string;
          provider_subscription_id?: string | null;
          subscription_id: string;
          tenant_id: string;
        };
        Update: {
          amount?: number;
          change_id?: string | null;
          created_at?: string;
          currency?: string;
          id?: string;
          method?: string | null;
          paid_at?: string;
          period_end?: string | null;
          period_start?: string | null;
          provider?: string;
          provider_invoice_id?: string | null;
          provider_payment_id?: string;
          provider_subscription_id?: string | null;
          subscription_id?: string;
          tenant_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subscription_payments_change_fkey";
            columns: ["tenant_id", "change_id"];
            isOneToOne: false;
            referencedRelation: "subscription_changes";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_payments_subscription_fkey";
            columns: ["tenant_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_payments_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      subscription_refunds: {
        Row: {
          amount: number;
          attempts: number;
          change_id: string | null;
          claimed_at: string | null;
          created_at: string;
          currency: string;
          id: string;
          last_error: string | null;
          payment_id: string;
          processed_at: string | null;
          provider: string;
          provider_refund_id: string | null;
          reason: string;
          status: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          attempts?: number;
          change_id?: string | null;
          claimed_at?: string | null;
          created_at?: string;
          currency: string;
          id?: string;
          last_error?: string | null;
          payment_id: string;
          processed_at?: string | null;
          provider: string;
          provider_refund_id?: string | null;
          reason?: string;
          status?: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          attempts?: number;
          change_id?: string | null;
          claimed_at?: string | null;
          created_at?: string;
          currency?: string;
          id?: string;
          last_error?: string | null;
          payment_id?: string;
          processed_at?: string | null;
          provider?: string;
          provider_refund_id?: string | null;
          reason?: string;
          status?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subscription_refunds_change_fkey";
            columns: ["tenant_id", "change_id"];
            isOneToOne: false;
            referencedRelation: "subscription_changes";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_refunds_payment_fkey";
            columns: ["tenant_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "subscription_payments";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "subscription_refunds_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      subscriptions: {
        Row: {
          billing_cycle: string;
          cancel_at_period_end: boolean;
          created_at: string;
          created_by: string | null;
          current_period_end: string;
          current_period_start: string;
          grace_ends_at: string | null;
          id: string;
          plan_id: string;
          provider: string;
          provider_cancel_requested_at: string | null;
          provider_subscription_id: string | null;
          read_only_ends_at: string | null;
          status: string;
          status_changed_at: string;
          tenant_id: string;
          trial_ends_at: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          billing_cycle?: string;
          cancel_at_period_end?: boolean;
          created_at?: string;
          created_by?: string | null;
          current_period_end: string;
          current_period_start?: string;
          grace_ends_at?: string | null;
          id?: string;
          plan_id: string;
          provider?: string;
          provider_cancel_requested_at?: string | null;
          provider_subscription_id?: string | null;
          read_only_ends_at?: string | null;
          status: string;
          status_changed_at?: string;
          tenant_id: string;
          trial_ends_at?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          billing_cycle?: string;
          cancel_at_period_end?: boolean;
          created_at?: string;
          created_by?: string | null;
          current_period_end?: string;
          current_period_start?: string;
          grace_ends_at?: string | null;
          id?: string;
          plan_id?: string;
          provider?: string;
          provider_cancel_requested_at?: string | null;
          provider_subscription_id?: string | null;
          read_only_ends_at?: string | null;
          status?: string;
          status_changed_at?: string;
          tenant_id?: string;
          trial_ends_at?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "subscriptions_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      suppliers: {
        Row: {
          address: NonNullable<Json>;
          code: string;
          contact_person: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          email: string | null;
          gstin: string | null;
          id: string;
          is_active: boolean;
          name: string;
          notes: string | null;
          payment_terms_days: number | null;
          phone_e164: string | null;
          state_code: string | null;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          address?: NonNullable<Json>;
          code: string;
          contact_person?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          email?: string | null;
          gstin?: string | null;
          id?: string;
          is_active?: boolean;
          name: string;
          notes?: string | null;
          payment_terms_days?: number | null;
          phone_e164?: string | null;
          state_code?: string | null;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          address?: NonNullable<Json>;
          code?: string;
          contact_person?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          email?: string | null;
          gstin?: string | null;
          id?: string;
          is_active?: boolean;
          name?: string;
          notes?: string | null;
          payment_terms_days?: number | null;
          phone_e164?: string | null;
          state_code?: string | null;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "suppliers_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      support_ticket_attachments: {
        Row: {
          author_id: string | null;
          author_type: string;
          created_at: string;
          id: string;
          is_internal: boolean;
          mime: string;
          original_name: string | null;
          path: string;
          size_bytes: number;
          tenant_id: string;
          ticket_id: string;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string | null;
          author_type: string;
          created_at?: string;
          id?: string;
          is_internal?: boolean;
          mime: string;
          original_name?: string | null;
          path: string;
          size_bytes: number;
          tenant_id: string;
          ticket_id: string;
        };
        Update: {
          author_id?: string | null;
          author_type?: string;
          created_at?: string;
          id?: string;
          is_internal?: boolean;
          mime?: string;
          original_name?: string | null;
          path?: string;
          size_bytes?: number;
          tenant_id?: string;
          ticket_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "support_ticket_attachments_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "support_ticket_attachments_ticket_fkey";
            columns: ["tenant_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "support_tickets";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      support_ticket_events: {
        Row: {
          actor_id: string | null;
          actor_type: string;
          created_at: string;
          event: string;
          from_value: string | null;
          id: string;
          tenant_id: string;
          ticket_id: string;
          to_value: string | null;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          actor_type: string;
          created_at?: string;
          event: string;
          from_value?: string | null;
          id?: string;
          tenant_id: string;
          ticket_id: string;
          to_value?: string | null;
        };
        Update: {
          actor_id?: string | null;
          actor_type?: string;
          created_at?: string;
          event?: string;
          from_value?: string | null;
          id?: string;
          tenant_id?: string;
          ticket_id?: string;
          to_value?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "support_ticket_events_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "support_ticket_events_ticket_fkey";
            columns: ["tenant_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "support_tickets";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      support_ticket_messages: {
        Row: {
          author_id: string | null;
          author_type: string;
          body: string;
          created_at: string;
          id: string;
          is_internal: boolean;
          tenant_id: string;
          ticket_id: string;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string | null;
          author_type: string;
          body: string;
          created_at?: string;
          id?: string;
          is_internal?: boolean;
          tenant_id: string;
          ticket_id: string;
        };
        Update: {
          author_id?: string | null;
          author_type?: string;
          body?: string;
          created_at?: string;
          id?: string;
          is_internal?: boolean;
          tenant_id?: string;
          ticket_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "support_ticket_messages_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "support_ticket_messages_ticket_fkey";
            columns: ["tenant_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "support_tickets";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      support_tickets: {
        Row: {
          assigned_to: string | null;
          category: string;
          closed_at: string | null;
          created_at: string;
          created_by: string | null;
          first_response_at: string | null;
          id: string;
          last_activity_at: string;
          number: number;
          priority: string;
          rated_at: string | null;
          rating: number | null;
          rating_comment: string | null;
          resolved_at: string | null;
          sla_due_at: string;
          status: string;
          subject: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_to?: string | null;
          category: string;
          closed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          first_response_at?: string | null;
          id?: string;
          last_activity_at?: string;
          number?: never;
          priority?: string;
          rated_at?: string | null;
          rating?: number | null;
          rating_comment?: string | null;
          resolved_at?: string | null;
          sla_due_at: string;
          status?: string;
          subject: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          assigned_to?: string | null;
          category?: string;
          closed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          first_response_at?: string | null;
          id?: string;
          last_activity_at?: string;
          number?: never;
          priority?: string;
          rated_at?: string | null;
          rating?: number | null;
          rating_comment?: string | null;
          resolved_at?: string | null;
          sla_due_at?: string;
          status?: string;
          subject?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "support_tickets_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tags: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          name: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          name: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          name?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tags_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tax_rates: {
        Row: {
          cess_rate: number;
          created_at: string;
          created_by: string | null;
          id: string;
          is_active: boolean;
          kind: string;
          name: string;
          rate: number;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          cess_rate?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          kind?: string;
          name: string;
          rate: number;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          cess_rate?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          kind?: string;
          name?: string;
          rate?: number;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tax_rates_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_branches: {
        Row: {
          address: NonNullable<Json>;
          code: string;
          created_at: string;
          created_by: string | null;
          email: string | null;
          gstin: string | null;
          id: string;
          is_active: boolean;
          is_default: boolean;
          name: string;
          phone: string | null;
          state_code: string | null;
          tenant_id: string;
          timezone: string | null;
          updated_at: string;
          updated_by: string | null;
          working_hours: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          address?: NonNullable<Json>;
          code: string;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          gstin?: string | null;
          id?: string;
          is_active?: boolean;
          is_default?: boolean;
          name: string;
          phone?: string | null;
          state_code?: string | null;
          tenant_id: string;
          timezone?: string | null;
          updated_at?: string;
          updated_by?: string | null;
          working_hours?: NonNullable<Json>;
        };
        Update: {
          address?: NonNullable<Json>;
          code?: string;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          gstin?: string | null;
          id?: string;
          is_active?: boolean;
          is_default?: boolean;
          name?: string;
          phone?: string | null;
          state_code?: string | null;
          tenant_id?: string;
          timezone?: string | null;
          updated_at?: string;
          updated_by?: string | null;
          working_hours?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_branches_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_branding: {
        Row: {
          app_name: string | null;
          created_at: string;
          email_from_name: string | null;
          favicon_file_id: string | null;
          invoice_footer: string | null;
          logo_file_id: string | null;
          primary_colour: string | null;
          secondary_colour: string | null;
          tenant_id: string;
          theme: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          app_name?: string | null;
          created_at?: string;
          email_from_name?: string | null;
          favicon_file_id?: string | null;
          invoice_footer?: string | null;
          logo_file_id?: string | null;
          primary_colour?: string | null;
          secondary_colour?: string | null;
          tenant_id: string;
          theme?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          app_name?: string | null;
          created_at?: string;
          email_from_name?: string | null;
          favicon_file_id?: string | null;
          invoice_footer?: string | null;
          logo_file_id?: string | null;
          primary_colour?: string | null;
          secondary_colour?: string | null;
          tenant_id?: string;
          theme?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_branding_favicon_file_fkey";
            columns: ["tenant_id", "favicon_file_id"];
            isOneToOne: false;
            referencedRelation: "files";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "tenant_branding_logo_file_fkey";
            columns: ["tenant_id", "logo_file_id"];
            isOneToOne: false;
            referencedRelation: "files";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "tenant_branding_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_domains: {
        Row: {
          activated_at: string | null;
          created_at: string;
          created_by: string | null;
          dns_records: Json | null;
          failed_checks: number;
          failing_since: string | null;
          hostname: string;
          id: string;
          is_primary: boolean;
          last_checked_at: string | null;
          last_error: string | null;
          next_check_at: string | null;
          provider_verification: Json | null;
          removed_at: string | null;
          ssl_status: string | null;
          status: string;
          tenant_id: string;
          type: string;
          updated_at: string;
          verification_token: string | null;
          verified_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          activated_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          dns_records?: Json | null;
          failed_checks?: number;
          failing_since?: string | null;
          hostname: string;
          id?: string;
          is_primary?: boolean;
          last_checked_at?: string | null;
          last_error?: string | null;
          next_check_at?: string | null;
          provider_verification?: Json | null;
          removed_at?: string | null;
          ssl_status?: string | null;
          status?: string;
          tenant_id: string;
          type: string;
          updated_at?: string;
          verification_token?: string | null;
          verified_at?: string | null;
        };
        Update: {
          activated_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          dns_records?: Json | null;
          failed_checks?: number;
          failing_since?: string | null;
          hostname?: string;
          id?: string;
          is_primary?: boolean;
          last_checked_at?: string | null;
          last_error?: string | null;
          next_check_at?: string | null;
          provider_verification?: Json | null;
          removed_at?: string | null;
          ssl_status?: string | null;
          status?: string;
          tenant_id?: string;
          type?: string;
          updated_at?: string;
          verification_token?: string | null;
          verified_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_domains_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_entitlements: {
        Row: {
          computed_at: string;
          features: NonNullable<Json>;
          limits: NonNullable<Json>;
          module_key: string;
          source: string;
          tenant_id: string;
          valid_until: string | null;
        };
        ComputedFields: never;
        Insert: {
          computed_at?: string;
          features?: NonNullable<Json>;
          limits?: NonNullable<Json>;
          module_key: string;
          source: string;
          tenant_id: string;
          valid_until?: string | null;
        };
        Update: {
          computed_at?: string;
          features?: NonNullable<Json>;
          limits?: NonNullable<Json>;
          module_key?: string;
          source?: string;
          tenant_id?: string;
          valid_until?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_entitlements_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_limit_overrides: {
        Row: {
          created_at: string;
          created_by: string | null;
          expires_at: string | null;
          hard_limit: number | null;
          metric_key: string;
          reason: string;
          soft_limit: number | null;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          expires_at?: string | null;
          hard_limit?: number | null;
          metric_key: string;
          reason: string;
          soft_limit?: number | null;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          expires_at?: string | null;
          hard_limit?: number | null;
          metric_key?: string;
          reason?: string;
          soft_limit?: number | null;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_limit_overrides_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_modules: {
        Row: {
          created_at: string;
          disabled_at: string | null;
          enabled_at: string | null;
          is_enabled: boolean;
          module_key: string;
          settings: NonNullable<Json>;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          disabled_at?: string | null;
          enabled_at?: string | null;
          is_enabled?: boolean;
          module_key: string;
          settings?: NonNullable<Json>;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          disabled_at?: string | null;
          enabled_at?: string | null;
          is_enabled?: boolean;
          module_key?: string;
          settings?: NonNullable<Json>;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_modules_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_notification_channels: {
        Row: {
          channel: string;
          is_enabled: boolean;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          channel: string;
          is_enabled: boolean;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          channel?: string;
          is_enabled?: boolean;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_notification_channels_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_payment_accounts: {
        Row: {
          connected_at: string;
          connected_by: string | null;
          key_id: string;
          key_secret_id: string;
          provider: string;
          tenant_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          connected_at?: string;
          connected_by?: string | null;
          key_id: string;
          key_secret_id: string;
          provider?: string;
          tenant_id: string;
          updated_at?: string;
        };
        Update: {
          connected_at?: string;
          connected_by?: string | null;
          key_id?: string;
          key_secret_id?: string;
          provider?: string;
          tenant_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_payment_accounts_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_settings: {
        Row: {
          allow_negative_stock: boolean;
          booking_settings: NonNullable<Json>;
          created_at: string;
          currency: string;
          date_format: string;
          discount_approval_percent: number | null;
          first_day_of_week: number;
          fy_start_month: number;
          invoice_settings: NonNullable<Json>;
          locale: string;
          round_off_total: boolean;
          tax_mode: string;
          tax_rounding: string;
          tenant_id: string;
          timezone: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          allow_negative_stock?: boolean;
          booking_settings?: NonNullable<Json>;
          created_at?: string;
          currency?: string;
          date_format?: string;
          discount_approval_percent?: number | null;
          first_day_of_week?: number;
          fy_start_month?: number;
          invoice_settings?: NonNullable<Json>;
          locale?: string;
          round_off_total?: boolean;
          tax_mode?: string;
          tax_rounding?: string;
          tenant_id: string;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          allow_negative_stock?: boolean;
          booking_settings?: NonNullable<Json>;
          created_at?: string;
          currency?: string;
          date_format?: string;
          discount_approval_percent?: number | null;
          first_day_of_week?: number;
          fy_start_month?: number;
          invoice_settings?: NonNullable<Json>;
          locale?: string;
          round_off_total?: boolean;
          tax_mode?: string;
          tax_rounding?: string;
          tenant_id?: string;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_settings_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: true;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_user_branches: {
        Row: {
          branch_id: string;
          created_at: string;
          created_by: string | null;
          tenant_id: string;
          tenant_user_id: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          created_at?: string;
          created_by?: string | null;
          tenant_id: string;
          tenant_user_id: string;
        };
        Update: {
          branch_id?: string;
          created_at?: string;
          created_by?: string | null;
          tenant_id?: string;
          tenant_user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_user_branches_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "tenant_user_branches_member_fkey";
            columns: ["tenant_id", "tenant_user_id"];
            isOneToOne: false;
            referencedRelation: "tenant_users";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      tenant_users: {
        Row: {
          all_branches: boolean;
          created_at: string;
          created_by: string | null;
          id: string;
          invited_by: string | null;
          is_owner: boolean;
          joined_at: string | null;
          status: string;
          status_changed_at: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          all_branches?: boolean;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invited_by?: string | null;
          is_owner?: boolean;
          joined_at?: string | null;
          status?: string;
          status_changed_at?: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id: string;
        };
        Update: {
          all_branches?: boolean;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invited_by?: string | null;
          is_owner?: boolean;
          joined_at?: string | null;
          status?: string;
          status_changed_at?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_users_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      tenants: {
        Row: {
          address: NonNullable<Json>;
          business_type: string;
          created_at: string;
          created_by: string | null;
          display_name: string;
          email: string | null;
          id: string;
          legal_name: string;
          owner_user_id: string;
          pan: string | null;
          phone: string | null;
          slug: string;
          status: string;
          status_changed_at: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          address?: NonNullable<Json>;
          business_type: string;
          created_at?: string;
          created_by?: string | null;
          display_name: string;
          email?: string | null;
          id?: string;
          legal_name: string;
          owner_user_id: string;
          pan?: string | null;
          phone?: string | null;
          slug: string;
          status?: string;
          status_changed_at?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          address?: NonNullable<Json>;
          business_type?: string;
          created_at?: string;
          created_by?: string | null;
          display_name?: string;
          email?: string | null;
          id?: string;
          legal_name?: string;
          owner_user_id?: string;
          pan?: string | null;
          phone?: string | null;
          slug?: string;
          status?: string;
          status_changed_at?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      usage_alerts: {
        Row: {
          id: string;
          level: string;
          metric_key: string;
          notified: boolean;
          period: string;
          resolved_at: string | null;
          tenant_id: string;
          threshold: number;
          triggered_at: string;
          used: number;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          level: string;
          metric_key: string;
          notified?: boolean;
          period: string;
          resolved_at?: string | null;
          tenant_id: string;
          threshold: number;
          triggered_at?: string;
          used: number;
        };
        Update: {
          id?: string;
          level?: string;
          metric_key?: string;
          notified?: boolean;
          period?: string;
          resolved_at?: string | null;
          tenant_id?: string;
          threshold?: number;
          triggered_at?: string;
          used?: number;
        };
        Relationships: [
          {
            foreignKeyName: "usage_alerts_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      usage_counters: {
        Row: {
          metric_key: string;
          period: string;
          tenant_id: string;
          updated_at: string;
          used: number;
        };
        ComputedFields: never;
        Insert: {
          metric_key: string;
          period: string;
          tenant_id: string;
          updated_at?: string;
          used?: number;
        };
        Update: {
          metric_key?: string;
          period?: string;
          tenant_id?: string;
          updated_at?: string;
          used?: number;
        };
        Relationships: [
          {
            foreignKeyName: "usage_counters_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      user_roles: {
        Row: {
          created_at: string;
          created_by: string | null;
          role_id: string;
          tenant_id: string;
          tenant_user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          role_id: string;
          tenant_id: string;
          tenant_user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          role_id?: string;
          tenant_id?: string;
          tenant_user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_roles_member_fkey";
            columns: ["tenant_id", "tenant_user_id"];
            isOneToOne: false;
            referencedRelation: "tenant_users";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "user_roles_role_fkey";
            columns: ["tenant_id", "role_id"];
            isOneToOne: false;
            referencedRelation: "roles";
            referencedColumns: ["tenant_id", "id"];
          },
        ];
      };
      warehouses: {
        Row: {
          branch_id: string;
          code: string;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          id: string;
          is_default: boolean;
          name: string;
          tenant_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          code: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          is_default?: boolean;
          name: string;
          tenant_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          branch_id?: string;
          code?: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          is_default?: boolean;
          name?: string;
          tenant_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "warehouses_branch_fkey";
            columns: ["tenant_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "tenant_branches";
            referencedColumns: ["tenant_id", "id"];
          },
          {
            foreignKeyName: "warehouses_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
        ];
      };
      webhook_events: {
        Row: {
          attempts: number;
          event_id: string;
          event_type: string | null;
          id: string;
          last_error: string | null;
          payload: NonNullable<Json>;
          processed_at: string | null;
          provider: string;
          received_at: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          event_id: string;
          event_type?: string | null;
          id?: string;
          last_error?: string | null;
          payload: NonNullable<Json>;
          processed_at?: string | null;
          provider: string;
          received_at?: string;
          status?: string;
        };
        Update: {
          attempts?: number;
          event_id?: string;
          event_type?: string | null;
          id?: string;
          last_error?: string | null;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          provider?: string;
          received_at?: string;
          status?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      accept_invitation: { Args: { p_token_hash: string }; Returns: string };
      accept_legal_documents: { Args: { p_versions: Json }; Returns: Json };
      access_context: { Args: { p_tenant_id: string }; Returns: Json };
      account_deletion: { Args: { p_tenant_id: string }; Returns: Json };
      account_deletion_files_removed: {
        Args: { p_done: boolean; p_id: string; p_removed: Json };
        Returns: Json;
      };
      account_deletion_objects: { Args: { p_id: string; p_limit?: number }; Returns: Json };
      account_deletion_reminders: { Args: { p_limit?: number }; Returns: number };
      add_custom_domain: { Args: { p_hostname: string; p_tenant_id: string }; Returns: string };
      add_support_attachment: {
        Args: { p_data: Json; p_tenant_id: string; p_ticket_id: string };
        Returns: string;
      };
      admin_account_deletion: { Args: { p_tenant_id: string }; Returns: Json };
      admin_add_platform_user: {
        Args: { p_email: string; p_reason: string; p_role: string };
        Returns: string;
      };
      admin_add_support_attachment: {
        Args: { p_data: Json; p_ticket_id: string };
        Returns: string;
      };
      admin_assign_plan: {
        Args: { p_billing_cycle: string; p_plan_key: string; p_reason: string; p_tenant_id: string };
        Returns: string;
      };
      admin_cancel_account_deletion: {
        Args: { p_reason: string; p_tenant_id: string };
        Returns: Json;
      };
      admin_comp_subscription: {
        Args: { p_days: number; p_reason: string; p_tenant_id: string };
        Returns: string;
      };
      admin_dashboard: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_delete_faq: { Args: { p_id: string }; Returns: undefined };
      admin_delete_flag: { Args: { p_key: string; p_reason: string }; Returns: undefined };
      admin_delete_help_article: { Args: { p_id: string }; Returns: undefined };
      admin_delete_help_category: { Args: { p_id: string }; Returns: undefined };
      admin_explain_flag: { Args: { p_key: string; p_slug: string }; Returns: Json };
      admin_extend_trial: {
        Args: { p_days: number; p_reason: string; p_tenant_id: string };
        Returns: string;
      };
      admin_get_entitlements: { Args: { p_tenant_id: string }; Returns: Json };
      admin_get_subscription: { Args: { p_tenant_id: string }; Returns: Json };
      admin_get_tenant: { Args: { p_tenant_id: string }; Returns: Json };
      admin_grant_messaging_credits: {
        Args: { p_amount: number; p_channel: string; p_reason: string; p_tenant_id: string };
        Returns: number;
      };
      admin_help_article: { Args: { p_id: string }; Returns: Json };
      admin_list_audit_logs: {
        Args: {
          p_action?: string;
          p_actor_email?: string;
          p_business?: string;
          p_cursor?: string;
          p_from?: string;
          p_include_views?: boolean;
          p_limit?: number;
          p_scope?: string;
          p_to?: string;
        };
        Returns: Json;
      };
      admin_list_custom_domains: {
        Args: { p_limit?: number; p_offset?: number; p_query?: string; p_status?: string };
        Returns: Json;
      };
      admin_list_flags: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_help: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_module_prices: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_modules: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_notification_templates: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_payments: {
        Args: {
          p_cursor?: string;
          p_from?: string;
          p_limit?: number;
          p_search?: string;
          p_to?: string;
        };
        Returns: Json;
      };
      admin_list_plans: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_platform_users: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_settings: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_support_tickets: {
        Args: { p_assigned?: string; p_limit?: number; p_offset?: number; p_search?: string; p_state?: string; p_tenant_id?: string };
        Returns: Json;
      };
      admin_list_tenants: {
        Args: { p_cursor?: string; p_limit?: number; p_search?: string; p_status?: string };
        Returns: Json;
      };
      admin_messaging_credits: { Args: { p_tenant_id: string }; Returns: Json };
      admin_prepare_support_attachment: {
        Args: { p_data: Json; p_ticket_id: string };
        Returns: Json;
      };
      admin_remove_custom_domain: { Args: { p_id: string; p_reason: string }; Returns: string };
      admin_remove_limit_override: {
        Args: { p_metric: string; p_reason: string; p_tenant_id: string };
        Returns: undefined;
      };
      admin_reply_support_ticket: {
        Args: { p_body: string; p_internal?: boolean; p_status?: string; p_ticket_id: string };
        Returns: string;
      };
      admin_request_domain_check: { Args: { p_id: string }; Returns: undefined };
      admin_reset_platform_user_mfa: {
        Args: { p_reason: string; p_user_id: string };
        Returns: undefined;
      };
      admin_revenue: { Args: { p_months?: number }; Returns: Json };
      admin_save_faq: { Args: { p_data: Json; p_id?: string }; Returns: string };
      admin_save_flag: { Args: { p_flag: Json; p_key: string }; Returns: undefined };
      admin_save_help_article: { Args: { p_data: Json; p_id?: string }; Returns: string };
      admin_save_help_category: { Args: { p_data: Json; p_id?: string }; Returns: string };
      admin_save_notification_template: {
        Args: {
          p_body: string;
          p_is_active: boolean;
          p_provider_template_id: string;
          p_reason: string;
          p_subject: string;
          p_template_id: string;
        };
        Returns: undefined;
      };
      admin_save_plan: { Args: { p_key: string; p_plan: Json }; Returns: undefined };
      admin_set_addon: {
        Args: { p_enabled: boolean; p_module_key: string; p_reason: string; p_tenant_id: string };
        Returns: undefined;
      };
      admin_set_flag_rule: {
        Args: {
          p_enabled: boolean;
          p_key: string;
          p_reason?: string;
          p_rollout_percent?: number;
          p_scope: string;
          p_target: string;
        };
        Returns: undefined;
      };
      admin_set_limit_override: {
        Args: {
          p_expires_at?: string;
          p_hard: number;
          p_metric: string;
          p_reason: string;
          p_soft: number;
          p_tenant_id: string;
        };
        Returns: undefined;
      };
      admin_set_module_dependency: {
        Args: { p_key: string; p_requires: string; p_type: string };
        Returns: Json;
      };
      admin_set_module_price: {
        Args: { p_amount: number; p_billing_cycle: string; p_module_key: string };
        Returns: undefined;
      };
      admin_set_plan_feature: {
        Args: { p_enabled: boolean; p_feature_key: string; p_key: string; p_value?: Json };
        Returns: Json;
      };
      admin_set_plan_limit: {
        Args: { p_hard: number; p_key: string; p_metric: string; p_soft: number };
        Returns: Json;
      };
      admin_set_plan_modules: { Args: { p_key: string; p_modules: string[] }; Returns: Json };
      admin_set_plan_price: {
        Args: { p_amount: number; p_billing_cycle: string; p_key: string };
        Returns: undefined;
      };
      admin_set_setting: {
        Args: { p_key: string; p_reason: string; p_value: Json };
        Returns: undefined;
      };
      admin_set_tenant_status: {
        Args: { p_reason: string; p_status: string; p_tenant_id: string };
        Returns: undefined;
      };
      admin_support_agents: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_support_attachment_file: {
        Args: { p_attachment_id: string; p_ticket_id: string };
        Returns: Json;
      };
      admin_support_ticket: { Args: { p_ticket_id: string }; Returns: Json };
      admin_update_module: { Args: { p_changes: Json; p_key: string }; Returns: Json };
      admin_update_platform_user: {
        Args: { p_is_active: boolean; p_reason: string; p_role: string; p_user_id: string };
        Returns: undefined;
      };
      admin_update_support_ticket: {
        Args: { p_changes: Json; p_ticket_id: string };
        Returns: Json;
      };
      admin_usage_alerts: { Args: { p_limit?: number }; Returns: Json };
      apply_subscription_event: {
        Args: {
          p_event: string;
          p_event_at: string;
          p_provider: string;
          p_provider_subscription_id: string;
        };
        Returns: Json;
      };
      apply_subscription_payment: {
        Args: { p_payment: Json; p_provider: string; p_subscription: Json };
        Returns: Json;
      };
      approve_purchase_order: { Args: { p_order_id: string }; Returns: undefined };
      attach_checkout_subscription: {
        Args: {
          p_change_id: string;
          p_provider_plan_id: string;
          p_provider_subscription_id: string;
        };
        Returns: undefined;
      };
      auth_email_branding: { Args: { p_slug: string; p_user_id: string }; Returns: Json };
      available_slots: {
        Args: {
          p_branch_id: string;
          p_date: string;
          p_online?: boolean;
          p_service_id: string;
          p_staff_id?: string;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      begin_account_deletion: { Args: { p_id: string }; Returns: Json };
      branding_image: { Args: { p_kind: string; p_slug: string }; Returns: Json };
      calculate_tax: {
        Args: {
          p_branch_id: string;
          p_discount?: Json;
          p_lines: Json;
          p_place_of_supply?: string;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      cancel_account_deletion: { Args: { p_tenant_id: string }; Returns: Json };
      cancel_import_job: { Args: { p_job_id: string }; Returns: undefined };
      cancel_invoice: {
        Args: { p_invoice_id: string; p_reason: string };
        Returns: undefined;
      };
      cancel_purchase_order: {
        Args: { p_order_id: string; p_reason?: string };
        Returns: undefined;
      };
      cancel_subscription: { Args: { p_tenant_id: string }; Returns: Json };
      change_customer_group_members: { Args: { p_add?: string[]; p_group_id: string; p_remove?: string[]; p_tenant_id: string }; Returns: number };
      charge_message: { Args: { p_notification_id: string }; Returns: Json };
      check_usage_alerts: { Args: Record<PropertyKey, never>; Returns: Json };
      claim_account_deletion: { Args: { p_lock_seconds?: number }; Returns: Json };
      claim_data_export: { Args: { p_lock_seconds?: number }; Returns: Json };
      claim_domain_checks: { Args: { p_id?: string; p_limit?: number }; Returns: Json };
      claim_notifications: {
        Args: { p_limit?: number; p_lock_seconds?: number };
        Returns: Json;
      };
      claim_subscription_refunds: {
        Args: { p_ids?: string[]; p_limit?: number };
        Returns: Json;
      };
      clear_booking_policy: {
        Args: { p_branch_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      close_support_ticket: {
        Args: { p_tenant_id: string; p_ticket_id: string };
        Returns: undefined;
      };
      commit_import_job: { Args: { p_job_id: string }; Returns: Json };
      complete_data_export: {
        Args: { p_id: string; p_parts: Json; p_summary: Json };
        Returns: undefined;
      };
      complete_notification: {
        Args: { p_id: string; p_in_app?: Json; p_provider_message_id?: string };
        Returns: undefined;
      };
      complete_onboarding_step: {
        Args: { p_status?: string; p_step: string; p_tenant_id: string };
        Returns: Json;
      };
      confirm_scheduled_change: {
        Args: { p_provider: string; p_provider_subscription_id: string };
        Returns: Json;
      };
      connect_payment_account: {
        Args: { p_key_id: string; p_key_secret: string; p_tenant_id: string };
        Returns: undefined;
      };
      consent_preferences: { Args: { p_tenant_id: string; p_token: string }; Returns: Json };
      create_appointment: {
        Args: { p_appointment: Json; p_tenant_id: string };
        Returns: string;
      };
      create_branch: { Args: { p_branch: Json; p_tenant_id: string }; Returns: string };
      create_commission_rule: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_customer: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_customer_group: { Args: { p_name: string; p_tenant_id: string }; Returns: string };
      create_customer_note: {
        Args: { p_customer_id: string; p_note: Json; p_tenant_id: string };
        Returns: string;
      };
      create_follow_up: { Args: { p_customer_id: string; p_data: Json; p_tenant_id: string }; Returns: string };
      create_goods_receipt: { Args: { p_data: Json; p_tenant_id: string }; Returns: Json };
      create_holiday: { Args: { p_holiday: Json; p_tenant_id: string }; Returns: string };
      create_import_job: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_invitation: {
        Args: {
          p_all_branches: boolean;
          p_branch_ids: string[];
          p_email: string;
          p_role_ids: string[];
          p_tenant_id: string;
          p_token_hash: string;
        };
        Returns: Json;
      };
      create_invoice: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_membership: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_package: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_product: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_product_category: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_product_variant: { Args: { p_data: Json; p_product_id: string }; Returns: string };
      create_purchase_order: { Args: { p_data: Json; p_tenant_id: string }; Returns: Json };
      create_resource: { Args: { p_resource: Json; p_tenant_id: string }; Returns: string };
      create_role: { Args: { p_role: Json; p_tenant_id: string }; Returns: string };
      create_service:{ Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_service_category: {
        Args: { p_name: string; p_tenant_id: string };
        Returns: string;
      };
      create_staff: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_staff_break: { Args: { p_break: Json; p_staff_id: string }; Returns: string };
      create_supplier: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_support_ticket: {
        Args: { p_tenant_id: string; p_ticket: Json };
        Returns: string;
      };
      create_tax_rate: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      create_warehouse: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      customer_bookings: {
        Args: { p_customer_id: string; p_tenant_id: string };
        Returns: Json;
      };
      customer_cancel_booking: {
        Args: {
          p_appointment_id: string;
          p_customer_id: string;
          p_reason?: string;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      customer_communications: {
        Args: {
          p_before_at?: string;
          p_before_id?: string;
          p_customer_id: string;
          p_limit?: number;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      customer_consent_history: { Args: { p_customer_id: string; p_tenant_id: string }; Returns: Json };
      customer_login_start: {
        Args: { p_phone: string; p_tenant_id: string };
        Returns: Json;
      };
      customer_login_verify: {
        Args: {
          p_code: string;
          p_ip?: unknown;
          p_phone: string;
          p_tenant_id: string;
          p_user_agent?: string;
        };
        Returns: Json;
      };
      customer_logout: {
        Args: { p_tenant_id: string; p_token: string };
        Returns: undefined;
      };
      customer_session: {
        Args: { p_tenant_id: string; p_token: string };
        Returns: Json;
      };
      customer_summary: {
        Args: { p_customer_id: string; p_tenant_id: string };
        Returns: Json;
      };
      customer_timeline: {
        Args: {
          p_before_at?: string;
          p_before_id?: string;
          p_customer_id: string;
          p_limit?: number;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      dashboard_summary: {
        Args: {
          p_branch_id?: string;
          p_from: string;
          p_tenant_id: string;
          p_to: string;
        };
        Returns: Json;
      };
      data_export_download: {
        Args: { p_id: string; p_part: number; p_tenant_id: string };
        Returns: Json;
      };
      data_export_files: {
        Args: { p_after_created?: string; p_after_id?: string; p_id: string; p_limit?: number };
        Returns: Json;
      };
      data_export_plan: { Args: { p_id: string }; Returns: Json };
      data_export_rows: {
        Args: { p_after?: Json; p_id: string; p_limit?: number; p_table: string };
        Returns: Json;
      };
      delete_commission_rule: { Args: { p_rule_id: string }; Returns: undefined };
      delete_customer: { Args: { p_customer_id: string }; Returns: undefined };
      delete_customer_contact: {
        Args: { p_contact_id: string; p_customer_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      delete_customer_group: { Args: { p_group_id: string; p_tenant_id: string }; Returns: undefined };
      delete_customer_note: {
        Args: { p_customer_id: string; p_note_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      delete_holiday: { Args: { p_holiday_id: string }; Returns: undefined };
      delete_membership: { Args: { p_membership_id: string }; Returns: undefined };
      delete_package: { Args: { p_package_id: string }; Returns: undefined };
      delete_patient: { Args: { p_customer_id: string; p_tenant_id: string }; Returns: undefined };
      delete_product: { Args: { p_product_id: string }; Returns: undefined };
      delete_product_category: { Args: { p_category_id: string }; Returns: undefined };
      delete_product_variant: { Args: { p_variant_id: string }; Returns: undefined };
      delete_resource: { Args: { p_resource_id: string }; Returns: undefined };
      delete_role: { Args: { p_role_id: string; p_tenant_id: string }; Returns: undefined };
      delete_service:{ Args: { p_service_id: string }; Returns: undefined };
      delete_service_category: { Args: { p_category_id: string }; Returns: undefined };
      delete_staff_break: { Args: { p_break_id: string }; Returns: undefined };
      delete_supplier: { Args: { p_supplier_id: string }; Returns: undefined };
      delete_tag: { Args: { p_tag_id: string; p_tenant_id: string }; Returns: undefined };
      delete_warehouse: { Args: { p_warehouse_id: string }; Returns: undefined };
      deposit_refunds_due: {
        Args: { p_appointment_id?: string; p_limit?: number; p_tenant_id?: string };
        Returns: Json;
      };
      deposits_to_check: { Args: { p_limit?: number }; Returns: Json };
      disconnect_payment_account: {
        Args: { p_tenant_id: string };
        Returns: undefined;
      };
      document_numbering: {
        Args: { p_doc_type?: string; p_tenant_id: string };
        Returns: Json;
      };
      email_branding: { Args: { p_tenant_id: string }; Returns: Json };
      enqueue_notification: {
        Args: {
          p_channel: string;
          p_dedupe_key?: string;
          p_event_key: string;
          p_locale?: string;
          p_payload?: Json;
          p_recipient_email?: string;
          p_recipient_phone?: string;
          p_recipient_user_id: string;
          p_send_at?: string;
          p_tenant_id: string;
        };
        Returns: string;
      };
      erase_account_data: { Args: { p_id: string; p_limit?: number }; Returns: Json };
      expire_data_exports: { Args: { p_limit?: number }; Returns: Json };
      fail_account_deletion: {
        Args: { p_error: string; p_id: string; p_retry_seconds?: number };
        Returns: undefined;
      };
      fail_data_export: { Args: { p_error: string; p_id: string }; Returns: string };
      fail_notification: {
        Args: { p_error: string; p_id: string; p_permanent?: boolean };
        Returns: string;
      };
      feedback_request: { Args: { p_tenant_id: string; p_token: string }; Returns: Json };
      find_existing_keys: {
        Args: { p_entity: string; p_tenant_id: string; p_values: Json };
        Returns: Json;
      };
      finish_account_deletion: { Args: { p_id: string }; Returns: Json };
      finish_subscription_refund: {
        Args: { p_error?: string; p_provider_refund_id?: string; p_refund_id: string };
        Returns: Json;
      };
      get_customer_reminder_settings: { Args: { p_tenant_id: string }; Returns: Json };
      get_feedback_settings: { Args: { p_tenant_id: string }; Returns: Json };
      grant_platform_admin: {
        Args: { p_email: string; p_role?: string };
        Returns: string;
      };
      help_article: { Args: { p_slug: string }; Returns: Json };
      help_articles: {
        Args: { p_category?: string; p_limit?: number; p_query?: string; p_topic?: string };
        Returns: Json;
      };
      help_categories: { Args: Record<PropertyKey, never>; Returns: Json };
      help_faqs: {
        Args: { p_category?: string; p_limit?: number; p_query?: string; p_topic?: string };
        Returns: Json;
      };
      invitation_preview: { Args: { p_token_hash: string }; Returns: Json };
      invoice_appointment: { Args: { p_appointment_id: string; p_data: Json }; Returns: Json };
      issue_discount_approval: {
        Args: { p_branch_id: string; p_max_percent?: number; p_tenant_id: string };
        Returns: Json;
      };
      issue_subscription_invoices: { Args: { p_limit?: number }; Returns: Json };
      legal_status: { Args: Record<PropertyKey, never>; Returns: Json };
      list_custom_domains: { Args: { p_tenant_id: string }; Returns: Json };
      list_customer_memberships: {
        Args: { p_customer_id: string; p_usable?: boolean };
        Returns: Json;
      };
      list_data_exports: { Args: { p_tenant_id: string }; Returns: Json };
      list_feedback: {
        Args: {
          p_customer_id?: string;
          p_limit?: number;
          p_offset?: number;
          p_rating?: number;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      list_follow_up_assignees: { Args: { p_tenant_id: string }; Returns: Json };
      list_follow_ups: { Args: { p_assigned_to?: string; p_customer_id?: string; p_limit?: number; p_offset?: number; p_open?: boolean; p_tenant_id: string }; Returns: Json };
      list_members: {
        Args: { p_include_removed?: boolean; p_tenant_id: string };
        Returns: Json;
      };
      list_notification_templates: { Args: { p_tenant_id: string }; Returns: Json };
      list_roles: { Args: { p_tenant_id: string }; Returns: Json };
      list_support_tickets: {
        Args: { p_limit?: number; p_offset?: number; p_state?: string; p_tenant_id: string };
        Returns: Json;
      };
      list_trial_plans: { Args: Record<PropertyKey, never>; Returns: Json };
      log_customer_contact: {
        Args: { p_contact: Json; p_customer_id: string; p_tenant_id: string };
        Returns: string;
      };
      login_failures: { Args: { p_email: string; p_ip?: string }; Returns: Json };
      mark_provider_cancel_requested: {
        Args: { p_provider_subscription_id: string; p_subscription_id: string };
        Returns: undefined;
      };
      member_security: { Args: { p_tenant_id: string }; Returns: Json };
      my_platform_admin: { Args: Record<PropertyKey, never>; Returns: Json };
      my_sign_in_activity: { Args: { p_limit?: number }; Returns: Json };
      my_workspaces: { Args: Record<PropertyKey, never>; Returns: Json };
      notification_settings: { Args: { p_tenant_id: string }; Returns: Json };
      patient_visits: {
        Args: {
          p_before_at?: string;
          p_before_id?: string;
          p_customer_id: string;
          p_limit?: number;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      payment_account_credentials: {
        Args: { p_tenant_id: string };
        Returns: Json;
      };
      payment_summary: {
        Args: { p_branch_id?: string; p_from: string; p_tenant_id: string; p_to: string };
        Returns: Json;
      };
      platform_legal_details: { Args: Record<PropertyKey, never>; Returns: Json };
      platform_notice: { Args: Record<PropertyKey, never>; Returns: Json };
      portal_book: {
        Args: { p_booking: Json; p_ip?: unknown; p_tenant_id: string };
        Returns: Json;
      };
      portal_booking: {
        Args: { p_appointment_id: string; p_tenant_id: string };
        Returns: Json;
      };
      portal_business: { Args: { p_tenant_id: string }; Returns: Json };
      portal_slots: {
        Args: {
          p_branch_id: string;
          p_date: string;
          p_service_id: string;
          p_staff_id?: string;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      prepare_file_upload: { Args: { p_data: Json; p_tenant_id: string }; Returns: Json };
      prepare_support_attachment: {
        Args: { p_data: Json; p_tenant_id: string; p_ticket_id: string };
        Returns: Json;
      };
      provider_plan: {
        Args: {
          p_amount_minor: number;
          p_billing_cycle: string;
          p_currency: string;
          p_provider: string;
        };
        Returns: string;
      };
      provider_subscriptions_to_check: {
        Args: { p_limit?: number; p_provider: string };
        Returns: Json;
      };
      provision_tenant: {
        Args: {
          p_branch_name?: string;
          p_business_type: string;
          p_currency?: string;
          p_display_name: string;
          p_legal_name: string;
          p_plan_key?: string;
          p_slug: string;
          p_timezone?: string;
        };
        Returns: string;
      };
      public_site_by_hostname: { Args: { p_hostname: string }; Returns: Json };
      public_site_by_slug: { Args: { p_slug: string }; Returns: Json };
      purge_account_deletions: { Args: { p_limit?: number }; Returns: Json };
      queue_customer_reminders: { Args: { p_now?: string }; Returns: Json };
      rate_support_ticket: {
        Args: { p_rating: Json; p_tenant_id: string; p_ticket_id: string };
        Returns: undefined;
      };
      record_auth_event: {
        Args: {
          p_email?: string;
          p_event: string;
          p_ip?: unknown;
          p_request_id?: string;
          p_tenant_id?: string;
          p_user_agent?: string;
          p_user_id?: string;
        };
        Returns: string;
      };
      record_booking_marketing_consent: {
        Args: { p_appointment_id: string; p_tenant_id: string };
        Returns: boolean;
      };
      record_commission_export: {
        Args: {
          p_branch_id?: string;
          p_format: string;
          p_from: string;
          p_rows: number;
          p_staff_id?: string;
          p_tenant_id: string;
          p_to: string;
        };
        Returns: undefined;
      };
      record_deposit_refund: {
        Args: { p_deposit_id: string; p_payment_id: string; p_refund_id: string };
        Returns: undefined;
      };
      record_domain_check: { Args: { p_id: string; p_result: Json }; Returns: Json };
      record_export: {
        Args: { p_entity: string; p_format: string; p_rows: number; p_tenant_id: string };
        Returns: undefined;
      };
      record_notification_delivery: {
        Args: {
          p_channel: string;
          p_detail?: string;
          p_provider_message_id: string;
          p_status: string;
        };
        Returns: string;
      };
      record_opening_stock: { Args: { p_data: Json; p_tenant_id: string }; Returns: Json };
      record_payments: {
        Args: { p_idempotency_key?: string; p_invoice_id: string; p_payments: Json };
        Returns: Json;
      };
      record_provider_subscription_check: {
        Args: {
          p_error?: string;
          p_paid_count?: number;
          p_provider: string;
          p_provider_subscription_id: string;
          p_status?: string;
        };
        Returns: undefined;
      };
      record_report_export: {
        Args: {
          p_branch_id?: string;
          p_format: string;
          p_from: string;
          p_report: string;
          p_rows: number;
          p_tenant_id: string;
          p_to: string;
        };
        Returns: undefined;
      };
      record_whatsapp_opt_out: { Args: { p_phone: string }; Returns: number };
      register_file: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      register_patient: { Args: { p_data: Json; p_tenant_id: string }; Returns: string };
      release_account_deletion: { Args: { p_id: string }; Returns: undefined };
      release_deposit: { Args: { p_deposit_id: string }; Returns: undefined };
      remove_branding_file: {
        Args: { p_kind: string; p_tenant_id: string };
        Returns: undefined;
      };
      remove_custom_domain: { Args: { p_id: string; p_tenant_id: string }; Returns: string };
      remove_file: { Args: { p_file_id: string }; Returns: undefined };
      rename_customer_group: { Args: { p_group_id: string; p_name: string; p_tenant_id: string }; Returns: undefined };
      rename_tag: {
        Args: { p_name: string; p_tag_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      reply_support_ticket: {
        Args: { p_body: string; p_tenant_id: string; p_ticket_id: string };
        Returns: string;
      };
      report_appointments: {
        Args: {
          p_branch_id?: string;
          p_from: string;
          p_interval?: string;
          p_tenant_id: string;
          p_to: string;
        };
        Returns: Json;
      };
      report_commissions: {
        Args: {
          p_branch_id?: string;
          p_from: string;
          p_limit?: number;
          p_staff_id?: string;
          p_tenant_id: string;
          p_to: string;
        };
        Returns: Json;
      };
      report_customers: {
        Args: {
          p_branch_id?: string;
          p_from: string;
          p_limit?: number;
          p_tenant_id: string;
          p_to: string;
        };
        Returns: Json;
      };
      report_sales: {
        Args: {
          p_branch_id?: string;
          p_from: string;
          p_interval?: string;
          p_tenant_id: string;
          p_to: string;
        };
        Returns: Json;
      };
      report_services: {
        Args: { p_branch_id?: string; p_from: string; p_tenant_id: string; p_to: string };
        Returns: Json;
      };
      report_staff: {
        Args: { p_branch_id?: string; p_from: string; p_tenant_id: string; p_to: string };
        Returns: Json;
      };
      request_account_deletion: {
        Args: { p_confirm: string; p_reason?: string; p_tenant_id: string };
        Returns: Json;
      };
      request_custom_domain_check: {
        Args: { p_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      request_data_export: { Args: { p_tenant_id: string }; Returns: string };
      request_staff_leave: { Args: { p_leave: Json; p_staff_id: string }; Returns: string };
      reschedule_appointment: {
        Args: { p_appointment_id: string; p_changes: Json };
        Returns: undefined;
      };
      resend_invitation: {
        Args: { p_invitation_id: string; p_token_hash: string };
        Returns: Json;
      };
      reset_notification_template: {
        Args: { p_channel: string; p_event_key: string; p_locale: string; p_tenant_id: string };
        Returns: boolean;
      };
      resume_subscription: { Args: { p_tenant_id: string }; Returns: undefined };
      reverse_payment: {
        Args: { p_payment_id: string; p_reason: string };
        Returns: undefined;
      };
      revoke_invitation: { Args: { p_invitation_id: string }; Returns: undefined };
      run_subscription_lifecycle: { Args: { p_now?: string }; Returns: Json };
      save_data_export_progress: {
        Args: { p_id: string; p_lock_seconds?: number; p_parts: Json; p_progress: Json };
        Returns: undefined;
      };
      save_notification_template: {
        Args: {
          p_body: string;
          p_channel: string;
          p_event_key: string;
          p_locale: string;
          p_subject: string;
          p_tenant_id: string;
        };
        Returns: string;
      };
      save_provider_plan: {
        Args: {
          p_amount_minor: number;
          p_billing_cycle: string;
          p_currency: string;
          p_provider: string;
          p_provider_plan_id: string;
        };
        Returns: string;
      };
      search_customers: {
        Args: {
          p_group_id?: string;
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
          p_tag_id?: string;
          p_tenant_id: string;
        };
        Returns: Json;
      };
      search_patients: {
        Args: { p_limit?: number; p_offset?: number; p_query?: string; p_tenant_id: string };
        Returns: Json;
      };
      set_appointment_status: {
        Args: { p_appointment_id: string; p_change: Json };
        Returns: undefined;
      };
      set_booking_policy: {
        Args: { p_branch_id?: string; p_policy: Json; p_tenant_id: string };
        Returns: string;
      };
      set_branding_file: {
        Args: { p_kind: string; p_path: string; p_tenant_id: string };
        Returns: string;
      };
      set_consent_preferences: {
        Args: { p_choices: Json; p_tenant_id: string; p_token: string };
        Returns: Json;
      };
      set_consultation_type: {
        Args: { p_kind: string; p_service_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      set_customer_notification_channel: {
        Args: { p_channel: string; p_customer_id: string; p_enabled: boolean; p_tenant_id: string };
        Returns: undefined;
      };
      set_customer_reminder_settings: {
        Args: { p_settings: Json; p_tenant_id: string };
        Returns: Json;
      };
      set_customer_tags: {
        Args: { p_customer_id: string; p_tags: Json; p_tenant_id: string };
        Returns: undefined;
      };
      set_deposit_order: {
        Args: { p_deposit_id: string; p_order_id: string };
        Returns: string;
      };
      set_document_series: {
        Args: { p_branch_id: string; p_config: Json; p_doc_type: string; p_tenant_id: string };
        Returns: undefined;
      };
      set_enabled_modules: {
        Args: { p_module_keys: string[]; p_tenant_id: string };
        Returns: string[];
      };
      set_feedback_settings: {
        Args: { p_settings: Json; p_tenant_id: string };
        Returns: Json;
      };
      set_member_status: {
        Args: { p_member_id: string; p_status: string };
        Returns: undefined;
      };
      set_my_notification_preference: {
        Args: { p_channel: string; p_enabled: boolean; p_event_key: string; p_tenant_id: string };
        Returns: undefined;
      };
      set_notification_channel: {
        Args: { p_channel: string; p_enabled: boolean; p_tenant_id: string };
        Returns: undefined;
      };
      set_primary_custom_domain: {
        Args: { p_id?: string; p_tenant_id: string };
        Returns: undefined;
      };
      set_service_staff: { Args: { p_service_id: string; p_staff: Json }; Returns: undefined };
      set_staff_leave_status: {
        Args: { p_leave_id: string; p_note?: string; p_status: string };
        Returns: undefined;
      };
      set_staff_schedule: {
        Args: { p_breaks: Json; p_hours: Json; p_staff_id: string };
        Returns: undefined;
      };
      set_staff_services: { Args: { p_services: Json; p_staff_id: string }; Returns: undefined };
      settle_deposit: {
        Args: { p_deposit_id: string; p_payment?: Json };
        Returns: string;
      };
      site_privacy_notice: { Args: { p_tenant_id: string }; Returns: Json };
      slug_availability: { Args: { p_slug: string }; Returns: string };
      start_subscription_checkout: {
        Args: { p_billing_cycle: string; p_plan_key: string; p_tenant_id: string };
        Returns: Json;
      };
      submit_feedback: {
        Args: { p_feedback: Json; p_tenant_id: string; p_token: string };
        Returns: undefined;
      };
      subscription_history: {
        Args: { p_before?: string; p_limit?: number; p_tenant_id: string };
        Returns: Json;
      };
      subscription_overview: { Args: { p_tenant_id: string }; Returns: Json };
      subscription_quote: {
        Args: { p_billing_cycle: string; p_plan_key: string; p_tenant_id: string };
        Returns: Json;
      };
      subscriptions_to_stop: { Args: Record<PropertyKey, never>; Returns: Json };
      support_attachment_file: {
        Args: { p_attachment_id: string; p_tenant_id: string; p_ticket_id: string };
        Returns: Json;
      };
      support_ticket: {
        Args: { p_tenant_id: string; p_ticket_id: string };
        Returns: Json;
      };
      take_rate_limits: { Args: { p_limits: Json }; Returns: number };
      upcoming_customer_dates: {
        Args: { p_days?: number; p_tenant_id: string };
        Returns: Json;
      };
      update_branch: {
        Args: { p_branch_id: string; p_changes: Json };
        Returns: undefined;
      };
      update_commission_rule: { Args: { p_changes: Json; p_rule_id: string }; Returns: undefined };
      update_customer: {
        Args: { p_changes: Json; p_customer_id: string };
        Returns: undefined;
      };
      update_customer_note: {
        Args: { p_changes: Json; p_customer_id: string; p_note_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      update_discount_settings: {
        Args: { p_changes: Json; p_tenant_id: string };
        Returns: undefined;
      };
      update_follow_up: { Args: { p_changes: Json; p_follow_up_id: string; p_tenant_id: string }; Returns: undefined };
      update_holiday: { Args: { p_changes: Json; p_holiday_id: string }; Returns: undefined };
      update_inventory_settings: {
        Args: { p_changes: Json; p_tenant_id: string };
        Returns: undefined;
      };
      update_member_access: {
        Args: {
          p_all_branches: boolean;
          p_branch_ids?: string[];
          p_member_id: string;
          p_role_ids: string[];
        };
        Returns: undefined;
      };
      update_membership: {
        Args: { p_changes: Json; p_membership_id: string };
        Returns: undefined;
      };
      update_package: { Args: { p_changes: Json; p_package_id: string }; Returns: undefined };
      update_patient: {
        Args: { p_changes: Json; p_customer_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      update_product: { Args: { p_changes: Json; p_product_id: string }; Returns: undefined };
      update_product_category: { Args: { p_category_id: string; p_changes: Json }; Returns: undefined };
      update_product_variant: { Args: { p_changes: Json; p_variant_id: string }; Returns: undefined };
      update_purchase_order: {
        Args: { p_changes: Json; p_order_id: string };
        Returns: undefined;
      };
      update_resource: {
        Args: { p_changes: Json; p_resource_id: string };
        Returns: undefined;
      };
      update_role: {
        Args: { p_role: Json; p_role_id: string; p_tenant_id: string };
        Returns: undefined;
      };
      update_service: {
        Args: { p_changes: Json; p_service_id: string };
        Returns: undefined;
      };
      update_service_category: {
        Args: { p_category_id: string; p_changes: Json };
        Returns: undefined;
      };
      update_staff: {
        Args: { p_changes: Json; p_staff_id: string };
        Returns: undefined;
      };
      update_supplier: {
        Args: { p_changes: Json; p_supplier_id: string };
        Returns: undefined;
      };
      update_tax_rate: {
        Args: { p_changes: Json; p_tax_rate_id: string };
        Returns: undefined;
      };
      update_tax_settings: {
        Args: { p_changes: Json; p_tenant_id: string };
        Returns: undefined;
      };
      update_tenant_branding: {
        Args: { p_changes: Json; p_tenant_id: string };
        Returns: undefined;
      };
      update_tenant_profile: {
        Args: { p_changes: Json; p_tenant_id: string };
        Returns: undefined;
      };
      update_tenant_settings: {
        Args: { p_changes: Json; p_tenant_id: string };
        Returns: undefined;
      };
      update_warehouse: {
        Args: { p_changes: Json; p_warehouse_id: string };
        Returns: undefined;
      };
      write_audit_log: {
        Args: {
          p_action: string;
          p_changes?: Json;
          p_entity_id?: string;
          p_entity_type: string;
          p_ip?: unknown;
          p_request_id?: string;
          p_tenant_id: string;
          p_user_agent?: string;
        };
        Returns: string;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
