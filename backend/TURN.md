# TURN relay for Advocate 360 calls

The client app and staff web portal request ICE configuration when they start or answer a call. The backend issues a two-hour TURN credential to signed-in clients, junior advocates, and clerks. The shared secret stays on the backend and relay.

## Configure coturn on Ubuntu

1. Create a DNS name for the relay, such as `turn.example.com`, pointing to the VPS public IP. Install coturn with `sudo apt update` and `sudo apt install coturn`.
2. Generate a shared secret with `openssl rand -hex 32`. Set the following in `/etc/turnserver.conf`, using your relay hostname and the generated secret:

   ```ini
   listening-port=3478
   realm=turn.example.com
   fingerprint
   use-auth-secret
   static-auth-secret=REPLACE_WITH_GENERATED_SECRET
   min-port=49160
   max-port=49200
   no-multicast-peers
   no-cli
   ```

   If the VPS is behind public-to-private NAT, configure coturn's `external-ip=PUBLIC_IP/PRIVATE_IP` and forward the listening and relay ports. Allow TCP and UDP 3478 and UDP 49160–49200 through the VPS firewall and provider firewall. Adjust the relay port range for expected call volume.

3. Start or restart the relay with `sudo systemctl enable --now coturn` and `sudo systemctl restart coturn`. For networks that block standard TURN ports, add TURN over TLS using a certificate for the relay hostname and an available TLS listener port. A dedicated relay can use TCP 443 where it does not conflict with the HTTPS service.

## Connect Advocate 360

Set these variables in the Node backend environment and restart it. For local development, use the backend's `.env` file. Use the exact same secret as coturn.

```dotenv
TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp
TURN_SHARED_SECRET=REPLACE_WITH_GENERATED_SECRET
```

If you configure a TLS listener, append its `turns:` URL to `TURN_URLS`. Keep the secret out of frontend environment files and source control.

## Verify a relayed call

1. Temporarily set `CALL_TURN_RELAY_ONLY=true` on the backend and restart it. This forces both clients to use the relay and surfaces an error if neither can gather a relay candidate.
2. Sign in as a client on a phone using mobile data and as its assigned junior advocate or clerk in a browser on another network. Place a case call and verify two-way audio.
3. End the call and check **Case details → Call recordings** for the recording. Remove `CALL_TURN_RELAY_ONLY` and restart the backend to allow direct connections as well as TURN fallback.

[coturn reference](https://github.com/coturn/coturn/blob/master/README.turnserver)
