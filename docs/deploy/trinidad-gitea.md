---
title: Trinidad Gitea CI
summary: Paperclip image delivery and GitOps verification on Trinidad
---

## Delivery circuit

GitHub [BeezzonlineLab/paperclip](https://github.com/BeezzonlineLab/paperclip)
remains the source of truth. Developers push branches and submit pull requests
on GitHub. Merge approved changes into `master`; do not push application
changes directly to the Gitea mirror.

The planned Trinidad controller checks GitHub `master` every two minutes and
mirrors its exact SHA to the private `techwave/paperclip` repository in Gitea.
It dispatches the protected `ci` workflow with that SHA when the shared CI
slot is available. The workflow checks the source, builds with BuildKit and
publishes a SHA-tagged image to Scaleway Registry. Intermediate revisions may
be coalesced while another build is active.

The [GitOps change](https://github.com/BeezzonlineLab/internal_apps/pull/179)
must be merged into `internal_apps` and reconciled by Argo CD before this
Paperclip automation is available. At the time of this documentation update,
the PR is open. Do not treat the workflow definition as proof of a successful
build. Verify a successful run and its registry digest after activation.

## Access Gitea

Gitea is internal. With access to the Trinidad kubeconfig, run locally:

```sh
kubectl --kubeconfig="$HOME/.kube/trinidad.yaml" \
  -n internal-gitea-poc port-forward svc/gitea 13000:3000
```

Keep the command running and open
[http://127.0.0.1:13000/techwave/paperclip](http://127.0.0.1:13000/techwave/paperclip).
Sign in with an authorized Gitea account. The internal root URL may appear in
redirects; follow the [Gitea access runbook](https://github.com/BeezzonlineLab/internal_apps/blob/main/docs/gitea-poc/README.md)
if your browser requires the internal hostname to resolve to loopback. Remove
temporary hostname mappings when finished. Do not expose Gitea publicly.

## Branch protection and runs

In Gitea repository settings, inspect **Branches** and the protection rule for
`master`. The intended rule requires approval by `sebastien-pincemail` for
human merges. The authorized mirror must be able to update the protected
branch without giving developers a second source of truth. Verify the rule,
its approval allowlist and the mirror exception in the live settings before
relying on them. The pending GitOps change alone does not prove this rule is
active. Keep the executable `ci` branch restricted to trusted operators.

Open **Actions** in the repository to inspect the workflow run. Compare its
input `sha` and checkout revision to GitHub `master`. Open the build job and
the **Build and publish development image** step. The planned image name is
`rg.fr-par.scw.cloud/agenthive-trinidad-ci-poc/paperclip:sha-<40-character-SHA>`.
The step prints the published digest. Record both SHA and `sha256` digest;
verify the tag against the registry using authorized registry access.
Never paste registry credentials, tokens or SSH keys into logs or Git.

## Diagnose failures

1. Compare GitHub `master` with Gitea `master`. Inspect the
   `gitea-ci-sync` CronJob and its latest Jobs in `internal-gitea-poc` using
   the same kubeconfig. Check the controller logs for mirror or dispatch
   failures. Check repository access and the scoped deploy key with an
   authorized operator; do not print secret values.
2. If the SHA matches but no run appears, check the `ci` workflow branch,
   runner availability and the shared scheduler. An active build may delay
   dispatch. Check `gitea-runner` and `gitea-buildkit` readiness.
3. If a run fails, inspect the first failing step in Actions. Distinguish
   source checks, BuildKit connectivity and registry authentication or push
   errors. Have an operator verify scoped publisher credentials and expiry
   without copying their values.
4. If publication succeeds, verify the registry digest independently. A green
   build or published image does not update the running workload.

## Deployment is separate

Promote the reviewed image digest through the `internal_apps` Paperclip
StatefulSet manifest and the normal review and Argo CD reconciliation process.
Do not use the development tag as evidence of production deployment. Check
the Argo CD Application revision, sync and health, the running pod image ID,
and the Paperclip `/api/health` commit. Finally test the intended user flow.
If needed, revert the GitOps image change to the previous verified digest;
preserve the persistent volume and verify database compatibility first.
