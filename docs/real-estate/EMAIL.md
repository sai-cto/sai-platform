# Email to residents

Residents sign in to the portal with a code sent by email, so nobody real can sign in until this works.
The code is built and tested against a stand-in. **No mailbox is connected, and no resident has been
emailed.**

## How it works

- Everything the portal sends (sign-in codes, notices, alerts to the office) goes out through
  Microsoft 365 as one Real Estate mailbox. A copy stays in its Sent folder, and replies arrive there.
- Connecting the mailbox and emailing residents are **two separate steps**. With only the first done,
  email reaches just the addresses in `EMAIL_ALLOWED_RECIPIENTS` (nobody, if it is empty). Everyone else's is written in the log
  and not sent.
- Test mode never emails anyone outside that list, even after the second step.
- Sign-in codes are never kept in the log.
- If Microsoft 365 is busy, the email is tried up to three times. If it does not answer, it is not
  sent again, because it may have gone out.
- **Resident portal > Who can sign in** (Live) shows both steps, how many emails failed in the last
  seven days, and "Send me a test email".

## Connecting the mailbox (once)

Needs a Microsoft 365 administrator. The same was done for Hired Hands (`docs/hhmc-emails.md`).

1. Choose the address residents will see and write back to, and make it a **shared mailbox**. Someone
   has to read it.
2. In Entra, register an app called **SAI Real Estate Mail**, in this organization only, and make a
   client secret. Give it **no** API permissions: Graph's own Mail.Send would reach every mailbox.
3. In Exchange Online PowerShell, let the app send as that one mailbox only. Use the app's client id,
   and the object id shown under **Enterprise applications** (not App registrations).

   ```powershell
   New-ServicePrincipal -AppId <client id> -ObjectId <enterprise app object id> -DisplayName "SAI Real Estate Mail"
   New-ManagementScope -Name "SAI Real Estate Mail - one mailbox" -RecipientRestrictionFilter "PrimarySmtpAddress -eq '<mailbox>'"
   New-ManagementRoleAssignment -App <client id> -Role "Application Mail.Send" -CustomResourceScope "SAI Real Estate Mail - one mailbox"
   Test-ServicePrincipalAuthorization -Identity <client id> -Resource <mailbox>
   ```

   The last line must say `InScope: True`. Run it for another mailbox too: that must say `False`.
4. On a computer signed in to AWS:

   ```bash
   scripts/aws/sare-mail-setup.sh <client id> <mailbox>
   ```

   It asks for the secret without showing it, and restarts the console.
5. In the console, Live: Resident portal > Who can sign in > **Send me a test email**.

## Emailing residents

Needs the CTO's yes. Add `SARE_MAIL_RESIDENTS=true` to `.env.aws` and deploy. It does not change
who may be emailed by any other business. Taking the line out and deploying stops it again.

Client secrets expire (at most two years). When it does, sending fails, the status card counts the
failures, and nobody can sign in with a code: make a new secret and run
`scripts/aws/set-secret.sh sare-mail-client-secret`, then deploy.

| Setting | Where |
| --- | --- |
| `SARE_MAIL_CLIENT_ID`, `SARE_MAIL_FROM`, `SARE_MAIL_RESIDENTS` | `.env.aws` |
| `SARE_MAIL_CLIENT_SECRET` | Secrets Manager, `sai/console/sare-mail-client-secret` |
| The organization | `MICROSOFT_TENANT_ID`, already set |

Code: `src/core/notifications/graph.ts`, `src/modules/sare/portal/mail.ts`.
