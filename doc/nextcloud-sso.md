# Nextcloud sign-in

When Nextcloud SSO is enabled, users in the `paperclip-access` group can
create a Paperclip identity by signing in with Nextcloud. No Paperclip
password is required. The OIDC issuer, client credentials and HTTPS discovery
configuration must be set by the instance operator.

This does not grant organization membership. An administrator must grant
access through an organization invitation or the separately configured
Nextcloud access synchronization. An invited user can select **Continue with
Nextcloud** on the invitation page and return to it after sign-in.

Existing Paperclip accounts are not linked by email automatically. Sign in
to the existing account and use the explicit Nextcloud account-linking flow
instead. Password signup remains controlled by
`PAPERCLIP_AUTH_DISABLE_SIGN_UP` independently of Nextcloud sign-in.
