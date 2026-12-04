# Stampcard

Loyalty stamp cards for service businesses (barbers, detailers, salons) that live in the client's Apple Wallet. Clients need no app. The shop stamps cards from a web page using the phone camera.

## How it works

1. **Shop signs up** at `/` with a name, reward, number of visits and card colour, and sees the card take shape as they type. They sign in with Google, or choose a staff PIN if Google sign-in is not set up.
2. **Shop prints the QR poster** from the scanner page.
3. **Client scans the poster**, enters a name and mobile number, and gets a card. On an iPhone they tap "Add to Apple Wallet".
4. **Staff scan the client's card** at `/s/<shop>` to add a stamp. The card updates on the client's phone, with a lock-screen message.
5. **When the card is full**, the scanner shows a Redeem button and the card starts again.

## Run it

Needs Node 22.13 or newer.

```
npm install
npm start        # http://localhost:3000
npm test
```

Without Apple certificates the app runs in web-card mode: everything works, and the card is a web page instead of a Wallet pass. The phone camera only works over HTTPS (or on localhost), so test the scanner on a deployed copy.

## Owner sign-in with Google

With `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` set, owners create and manage their card by signing in with Google, and the sign-up form asks for no PIN. The owner's page at `/s/<shop>` is their dashboard: numbers, a link and QR code for clients to join, the scanner, the client list, and their team. Each team member gets a personal link that signs them in on their own phone, every stamp records who gave it, and removing someone ends their access at once.

1. In Google Cloud, open APIs & Services, then Credentials, and create an **OAuth client ID** of type Web application.
2. Add the authorised redirect URI `https://<your-site>/auth/google/callback`.
3. Set the client ID and secret as environment variables on your host.

Without those variables the app falls back to the staff PIN at sign-up. Shops made that way keep working with their PIN.

## Charge shops a monthly subscription

Leave this out and every shop is free. Set `STRIPE_SECRET_KEY` and a shop works only while its owner pays $9.99 a month (set `STRIPE_PRICE_ID` to charge a Price you made in Stripe instead). Owners pay on Stripe Checkout and manage or cancel through Stripe's billing portal; clients never pay.

In Stripe, add a webhook to `<BASE_URL>/stripe/webhook` for `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`. That is how a cancelled or unpaid subscription switches a shop off. Turn on the customer portal in Stripe's settings so "Billing and cancel" works.

## Reminders

Each shop picks a business type (barber, nails, lashes, salon, cafe, other). Some days after a client's last visit, their Wallet card gets a short message worded for that type ("Time to bring that fade back."), which shows on their lock screen. The owner can change the number of days, write their own message, or set days to 0 to turn it off. Reminders need Apple Wallet connected and the server left running, since a timer sends them.

## Connect Apple Wallet

You need a paid Apple Developer account.

1. In the developer portal, under Identifiers, create a **Pass Type ID** such as `pass.com.yourcompany.loyalty`.
2. Create a certificate for that Pass Type ID (it asks for a signing request, which Keychain Access can make), download it, and export it from Keychain as a `.p12` file.
3. Convert it to the two files the app reads:
   ```
   openssl pkcs12 -in pass.p12 -clcerts -nokeys -out certs/pass.pem
   openssl pkcs12 -in pass.p12 -nocerts -out certs/pass.key
   ```
   On OpenSSL 3, add `-legacy` if the export fails.
4. Download Apple's **WWDR G4** intermediate certificate from https://www.apple.com/certificateauthority/ and convert it:
   ```
   openssl x509 -inform der -in AppleWWDRCAG4.cer -out certs/wwdr.pem
   ```
5. Copy `.env.example` to `.env`, fill in `PASS_TYPE_ID`, `APPLE_TEAM_ID` and the certificate paths, then start with `node --env-file=.env server.js`.

The `certs/` folder and `.env` are ignored by git. Never commit them.

## Deploy

Fastest: open https://render.com/deploy?repo=https://github.com/alejandroaervante/aervante-test-app/tree/claude/apple-wallet-loyalty-roadmap-13zvtk and sign in. That uses `render.yaml` and Render's free plan, which is fine for trying it out but wipes all data whenever the service restarts or goes to sleep.

For real use, any host that runs Node and gives you HTTPS and a persistent disk will do (Render, Railway, Fly.io). Set the variables from `.env.example`; `BASE_URL` must be the public HTTPS address, because Wallet only accepts live updates from HTTPS.

## Known limits

- **No phone verification:** numbers are not confirmed by text message. A number that already has a card can only reopen it in the browser that holds the card; otherwise staff re-send the card from the client list.
- **Apple only:** Android clients get the web card. Google Wallet is not built yet.
- **No billing:** nothing charges shops yet. Shops made without Google sign-in are protected by their staff PIN only, and that PIN cannot be reset from the site.
- **English only:** the pages are not translated, though names and phone numbers from any country work.
- **Single server:** data is one SQLite file, and login throttling is held in memory.
- **Wallet button:** it is a plain black button. Apple asks for its official "Add to Apple Wallet" badge before a public launch.
