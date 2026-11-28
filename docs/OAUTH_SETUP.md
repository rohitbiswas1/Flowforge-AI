# FlowForge AI — Google & GitHub OAuth 2.0 Setup Guide

FlowForge AI implements standard server-side OAuth 2.0 Authorization Code flow with **PKCE (`S256`)**, workspace-bound single-use `OAuthState` CSRF tokens, AES-256-GCM encrypted token storage, automatic token refresh with concurrent refresh deduplication, and remote token revocation on disconnect.

---

## 1. Google Cloud Console Setup (Google Sheets & Gmail)

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the required APIs under **APIs & Services → Library**:
   - **Google Sheets API**
   - **Gmail API**
3. Configure **APIs & Services → OAuth consent screen**:
   - Choose **External** (for testing) or **Internal** (Google Workspace).
   - Add app name (`FlowForge AI`), support email, and developer contact.
   - Under **Scopes**, add:
     - `openid`, `email`, `profile`
     - `https://www.googleapis.com/auth/spreadsheets` (for Google Sheets)
     - `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/gmail.compose`, `https://www.googleapis.com/auth/gmail.modify` (for Gmail)
   - Under **Test users**, add your Google account email(s) while the app is in Testing mode.
4. Create **Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins: `http://localhost:3000`
   - Authorized redirect URIs:
     ```
     http://localhost:4000/api/v1/oauth/google/callback
     ```
5. Copy the **Client ID** and **Client Secret** into your root `.env`:
   ```env
   GOOGLE_CLIENT_ID="your-google-client-id"
   GOOGLE_CLIENT_SECRET="your-google-client-secret"
   ```
6. Restart the API server (`npm run dev:api`) and click **Connect Google Account** on the **Credentials** or **Integrations** page.

---

## 2. GitHub OAuth Setup (Optional)

1. Go to GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Set Authorization callback URL to:
   ```
   http://localhost:4000/api/v1/oauth/github/callback
   ```
3. Add `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` to `.env` and restart the API server.
