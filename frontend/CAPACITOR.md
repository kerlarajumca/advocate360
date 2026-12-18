# Advocate 360 client app

The native projects use the existing React company and individual client portals. The app ID is `com.rapidtechnologies.advocate360.client`. Use that identifier consistently when signing the app and creating store listings.

## Configure the server

1. Deploy the backend and PostgreSQL to the VPS. Run `npm run migrate:workspace` from the backend directory with the database environment configured.
2. Configure the production service with `NODE_ENV=production` and `MAIN_ADVOCATE_PASSWORD_HASH`. The backend enables production sign-in only when the latter is set. To generate a strong password and its hash, run the following locally from the backend directory. Save the password securely and put only the hash in the VPS service environment.

   ```sh
   node -e "require('./models/company-password').createPassword().then(({password,hash})=>console.log('Password: '+password+'\nMAIN_ADVOCATE_PASSWORD_HASH='+hash))"
   ```

3. Serve the API behind your HTTPS reverse proxy. Keep Node bound to loopback and have the proxy set `X-Forwarded-Proto` to the actual request scheme. Sign in through HTTPS and verify the company and individual client accounts before building the mobile app.

## Build for Android on Windows

1. Install Android Studio with Android SDK Platform 36 and use its bundled JDK. Install frontend dependencies with `npm ci`.
2. Copy `.env.example` to `.env.local` in the frontend directory. Set `VITE_ADVOCATE_API_ORIGIN` to the actual HTTPS origin of the VPS, such as `https://advocate.example.com`. Use the origin without `/api`. This URL is public and is built into the mobile app.
3. Run `npm run mobile:sync`, then `npm run mobile:android`. In Android Studio, run the app on an emulator or a connected Android phone.

## Build for iPhone

Use a Mac with Xcode. Set the same frontend API origin, run `npm ci` and `npm run mobile:sync`, then run `npm run mobile:ios`. Select an Apple development team in Xcode and test on a device.

Test sign-in, session restoration, assigned case access, microphone permission, in-app calls, and file sharing on Wi-Fi and mobile data before distributing the app. Mobile calling uses the existing WebRTC service. Test across separate networks and configure an appropriate TURN relay if direct peer connectivity fails.
