mock_provider "cloudflare" {}

variables {
  account_id       = "00000000000000000000000000000000"
  hostname         = "example-worker.example-account.workers.dev"
  worker_id        = "11111111111111111111111111111111"
  application_name = "Example Admin"
  policy_name      = "Example Owner"
  owner_email      = "owner@example.com"
}

run "admin_paths_and_preview_only" {
  command = plan

  assert {
    condition = (
      length(cloudflare_zero_trust_access_application.admin.destinations) == 3 &&
      cloudflare_zero_trust_access_application.admin.destinations[0].type == "public" &&
      cloudflare_zero_trust_access_application.admin.destinations[0].uri == "${var.hostname}/admin" &&
      cloudflare_zero_trust_access_application.admin.destinations[1].type == "public" &&
      cloudflare_zero_trust_access_application.admin.destinations[1].uri == "${var.hostname}/api/admin" &&
      cloudflare_zero_trust_access_application.admin.destinations[2].type == "preview_worker" &&
      cloudflare_zero_trust_access_application.admin.destinations[2].worker_id == var.worker_id
    )
    error_message = "Protect both admin paths and the selected Worker preview only."
  }

  assert {
    condition = (
      length(cloudflare_zero_trust_access_application.admin.policies) == 1 &&
      cloudflare_zero_trust_access_policy.owner.decision == "allow" &&
      length(cloudflare_zero_trust_access_policy.owner.include) == 1 &&
      one(cloudflare_zero_trust_access_policy.owner.include).email.email == var.owner_email
    )
    error_message = "A single owner email must be allowed."
  }
}

run "reject_wildcards" {
  command = plan
  variables {
    hostname    = "*.example-account.workers.dev"
    owner_email = "*@example.com"
  }
  expect_failures = [var.hostname, var.owner_email]
}
