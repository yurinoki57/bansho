variable "account_id" {
  type        = string
  description = "Cloudflare account ID."
  validation {
    condition     = can(regex("^[a-f0-9]{32}$", var.account_id))
    error_message = "Use a 32-character hexadecimal account ID."
  }
}

variable "hostname" {
  type        = string
  description = "Worker hostname without scheme, path or wildcard."
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]*[.][a-z0-9][a-z0-9-]*[.]workers[.]dev$", var.hostname))
    error_message = "Expected <worker>.<subdomain>.workers.dev."
  }
}

variable "worker_id" {
  type        = string
  description = "Worker ID for the preview_worker destination, not the script name."
  validation {
    condition     = can(regex("^[a-f0-9]{32}$", var.worker_id))
    error_message = "Use the Worker ID from Cloudflare."
  }
}

variable "application_name" {
  type        = string
  description = "Access application name."
}

variable "policy_name" {
  type        = string
  description = "Dedicated reusable Access policy name."
}

variable "owner_email" {
  type = string
  # Keep plans private. Marking include sensitive would trigger an Access update on import.
  description = "The single email address allowed through Access."
  validation {
    condition     = can(regex("^[^@ *]+@[^@ *]+[.][^@ *]+$", var.owner_email))
    error_message = "Use an individual email address."
  }
}
