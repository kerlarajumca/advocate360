# Exotel phone calls

Advocate 360 supports case-based click-to-call. A client selects **Call by phone** for an assigned junior advocate or clerk and consents to recording. Exotel calls the assigned staff member first, then the client's registered mobile. The Node backend polls Exotel for the final status and retrieves the MP3 once available. When the client also consents to OpenAI processing and the backend has an OpenAI key, it transcribes and summarizes the recording. Staff can review it under **Case details → Call recordings**.

## Configure

1. Complete Exotel onboarding and obtain a virtual number enabled for the programmable **Connect Two Numbers** API. Confirm that the account is allowed to connect and record these transactional calls. Enable signed recording access if required for the account.
2. Run `npm run migrate:workspace` from the backend directory.
3. Set the following in the backend service environment, or in `backend/.env` during local development. Use the API host shown in your Exotel account. The allowed hosts are `api.in.exotel.com` and `api.exotel.com`.

   ```dotenv
   EXOTEL_API_HOST=api.in.exotel.com
   EXOTEL_ACCOUNT_SID=your_account_sid
   EXOTEL_API_KEY=your_api_key
   EXOTEL_API_TOKEN=your_api_token
   EXOTEL_CALLER_ID=your_exophone
   ```

4. Restart the backend. In **Users**, set **Mobile for case calls** for the junior advocate or clerk. Junior advocates can also use the mobile saved in their master record if the user phone is blank. Save the client's mobile on the case, or set the company contact mobile as the fallback for company cases. Both numbers should be Indian mobiles, preferably in `+91` format.
5. With test numbers and consent, sign in as a client, select **Call by phone**, answer both call legs, and check the saved recording. Inform staff that this workflow records phone calls. The backend checks the call status asynchronously, so keep it running after the call ends.

## Route incoming calls to the assigned advocate

1. In **Masters → Junior Advocate**, add or edit the advocate and fill in **Mobile number for inbound calls**. Enter an Indian mobile number, preferably in `+91` format.
2. Assign the advocate to the case and save the client's mobile number on the case. For company cases, the lookup uses the company contact mobile and then the company phone when the more specific number is blank.
3. Set `EXOTEL_INBOUND_TOKEN` in the deployed backend environment to a randomly generated 64-character lowercase hexadecimal secret. Generate it with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and restart the backend.
4. In the Exotel flow attached to your ExoPhone, add a **Connect** applet with a **Dynamic URL**. Set the primary URL to `https://your-backend.example/api/exotel/inbound/<EXOTEL_INBOUND_TOKEN>`. Substitute the secret and keep the full URL private, including in reverse-proxy access logs.
5. Set the **We didn't dial anyone** and **If nobody answers** transitions to reception or voicemail. Call the ExoPhone from a registered test mobile and verify that the assigned advocate rings.

If you configure **Dial Whom → Dial phone number(s) returned by URL**, append `?format=plain` to the callback URL. This setting expects a plain-text phone number. Leave the suffix off for **Configure using Dynamic URL**, which expects JSON.

The lookup routes calls when all matching active cases point to one advocate with a valid mobile number. Closed, disposed, dismissed, settled, and withdrawn cases are excluded. Unknown callers, ambiguous assignments, and missing advocate numbers use the Exotel flow's fallback. Keep recording disabled in the Connect applet when using the plain-text URL.

[Connect Two Numbers](https://developer.exotel.com/docs/voice-v1/api-reference/connect-two-numbers) · [Call Details](https://developer.exotel.com/docs/voice-v1/api-reference/call-details) · [Secure recordings](https://docs.exotel.com/business-phone-system/secure-call-recording)
