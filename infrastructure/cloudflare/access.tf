resource "cloudflare_zero_trust_access_policy" "owner" {
  account_id = var.account_id
  name       = var.policy_name
  decision   = "allow"
  # Cloudflare returns this empty default on imported reusable policies.
  connection_rules = { rdp = {} }
  include          = [{ email = { email = var.owner_email } }]

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_zero_trust_access_application" "admin" {
  account_id                 = var.account_id
  name                       = var.application_name
  type                       = "self_hosted"
  domain                     = "${var.hostname}/admin"
  session_duration           = "24h"
  app_launcher_visible       = true
  http_only_cookie_attribute = true
  destinations = [
    { type = "public", uri = "${var.hostname}/admin" },
    { type = "public", uri = "${var.hostname}/api/admin" },
    { type = "preview_worker", worker_id = var.worker_id },
  ]
  policies = [{
    id         = cloudflare_zero_trust_access_policy.owner.id
    precedence = 1
  }]

  lifecycle {
    prevent_destroy = true
  }
}
