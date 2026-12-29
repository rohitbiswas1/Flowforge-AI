# Google OAuth Production Verification Guide

To allow public users to connect their own Google Sheets and Gmail accounts without seeing the **"Google hasn't verified this app"** warning screen, complete these steps in Google Cloud Console before launch.

---

## 1. Enable Required Google APIs

In Google Cloud Console → **APIs & Services → Library**, enable:
1. **Google Sheets API** (`sheets.googleapis.com`)
2. **Gmail API** (`gmail.googleapis.com`)

---

## 2. Configure the OAuth Consent Screen

Go to **APIs & Services → OAuth consent screen**:
1. **User Type**: Select **External** and click **Create**.
2. **App information**:
   - **App name**: `FlowForge AI`
   - **User support email**: your verified support email on your domain
   - **App logo**: upload the FlowForge AI logo
3. **App domain**:
   - **Application home page**: `https://yourdomain.com`
   - **Application privacy policy link**: `https://yourdomain.com/privacy`
   - **Application terms of service link**: `https://yourdomain.com/terms`
   - **Authorized domains**: add `yourdomain.com` (must be verified in Google Search Console)
4. **Developer contact information**: your operations email.

---

## 3. Add Scopes & Justifications

Under **Scopes → Add or Remove Scopes**, add only the scopes FlowForge AI requests:

| Scope | Type | Justification for Google Reviewer |
|---|---|---|
| `openid`, `email`, `profile` | Non-sensitive | Identify the user's connected Google account email in their workspace Credentials list. |
| `https://www.googleapis.com/auth/spreadsheets` | Sensitive | User-configured workflows read, append, format, and update rows in Google Sheets selected by the user. |
| `https://www.googleapis.com/auth/gmail.compose` | Restricted | User-configured workflows create Gmail drafts or send explicitly approved emails requested by the user. |
| `https://www.googleapis.com/auth/gmail.readonly` | Restricted | Optional read/search triggers and nodes configured by the user to summarize or filter their own inbox messages. |
| `https://www.googleapis.com/auth/gmail.modify` | Restricted | Optional label/archive workflow steps explicitly added by the user. |

> **Tip**: If your public launch only needs creating drafts/sending emails and writing to Sheets (without reading/modifying inbox messages), you can reduce scope friction by requesting only `spreadsheets` and `gmail.compose`.

---

## 4. Configure OAuth 2.0 Client Redirect URIs

Under **APIs & Services → Credentials → Create Credentials → OAuth client ID** (Web application):

### Local Development
- **Authorized JavaScript origins**:
  - `http://localhost:3002`
  - `http://localhost:4000`
- **Authorized redirect URIs**:
  - `http://localhost:4000/api/v1/oauth/google/callback`
  - `http://localhost:4000/api/v1/oauth/google-link/callback`
  - `http://localhost:3002/api/auth/callback/google`

### Production (`https://yourdomain.com`)
- **Authorized JavaScript origins**:
  - `https://yourdomain.com`
- **Authorized redirect URIs**:
  - `https://yourdomain.com/api/v1/oauth/google/callback`
  - `https://yourdomain.com/api/v1/oauth/google-link/callback`
  - `https://yourdomain.com/api/auth/callback/google`

*(Replace `yourdomain.com` with your API subdomain if the API is hosted separately, e.g. `https://api.yourdomain.com/api/v1/oauth/google/callback`.)*

---

## 5. Publish & Submit for Verification

1. Click **Publish App** on the OAuth consent screen to move from *Testing* to *In production*.
2. Click **Prepare for verification**:
   - Record a short unlisted YouTube screen recording showing:
     1. Your app home page (`https://yourdomain.com`) and Privacy Policy (`/privacy`)
     2. Clicking **Connect Google Sheets / Gmail**, showing the OAuth consent screen with the Client ID visible in the browser URL bar
     3. Approving access and seeing the workflow append formatted rows to Google Sheets / create a Gmail draft
   - Provide the scope justifications above.
   - Note: Because `gmail.compose` / `gmail.readonly` are **Restricted scopes**, Google may require an annual CASA Tier 2 security assessment for unrestricted public use above 100 test users.
