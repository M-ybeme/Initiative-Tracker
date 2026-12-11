// Playwright global setup: a local TURN server for the Live Share specs, so the relayed (TURN)
// path is tested without Cloudflare or the internet. playwright.config.js gives the local signaling
// relay the same URL and credentials (DEV_TURN_*), so its /turn-credentials endpoint hands them out.
// node-turn is a small UDP TURN server, used only here; it listens on loopback only.
import Turn from 'node-turn';

export const TEST_TURN_PORT = 3479;

export default async function startTestTurnServer() {
  const server = createTestTurnServer({
    username: process.env.LIVE_SHARE_TEST_TURN_USERNAME,
    credential: process.env.LIVE_SHARE_TEST_TURN_CREDENTIAL,
  });
  return async () => server.stop();
}

// The node-turn server with its defects corrected (below). Exported so a unit test can run one on its
// own port (tests/unit/live-share-test-turn-server.test.js).
export function createTestTurnServer({ username, credential, port = TEST_TURN_PORT, minPort = 49160, maxPort = 49260 }) {
  const server = new Turn({
    authMech: 'long-term',
    credentials: { [username]: credential },
    realm: 'live-share-test',
    listeningPort: port,
    listeningIps: ['127.0.0.1'],
    relayIps: ['127.0.0.1'],
    minPort,
    maxPort,
    debugLevel: 'OFF',
  });
  // Three node-turn 0.0.6 defects that real TURN servers (coturn, Cloudflare) do not have, found in
  // Milestone 8 profiling, where every relayed link died about 40 s after it was set up:
  //  - its ChannelBind success response carries no MESSAGE-INTEGRITY (its other authenticated responses
  //    do), so Chrome ignores it, retransmits the ChannelBind until its STUN transaction times out
  //    (~39.75 s) and then tears the relayed connection down;
  //  - it never relays ChannelData a client sends (RFC 8656 section 12.5), only Send indications, so
  //    once a ChannelBind does succeed the client's data goes nowhere (forwarded below);
  //  - its Refresh handler reads two fields its constructor never sets (it sets maxAllocateLifetime /
  //    defaultAllocatetLifetime), so a lifetime-extending Refresh computes NaN and deletes the
  //    allocation at once (Chrome would refresh after ~9 minutes).
  const bind = server.channelBind.channelBind.bind(server.channelBind);
  server.channelBind.channelBind = (msg, reply) => {
    const resolve = reply.resolve.bind(reply);
    reply.resolve = () => {
      reply.addAttribute('message-integrity');
      return resolve();
    };
    return bind(msg, reply);
  };
  server.maxAllocateTimeout = server.maxAllocateLifetime;
  server.defaultLifetime = server.defaultAllocatetLifetime;
  server.start();
  for (const socket of server.network.sockets) {
    socket.on('message', (data, rinfo) => {
      // ChannelData: a 4-byte header (channel 0x4000-0x7FFE, length), then the payload. node-turn's own
      // listener ignores it.
      if (data.length < 4 || data[0] < 0x40 || data[0] > 0x7f) return;
      const length = data.readUInt16BE(2);
      if (length > data.length - 4) return;
      const allocation = Object.values(server.allocations).find(
        (a) => a.transport.socket === socket && a.transport.dst.address === rinfo.address && a.transport.dst.port === rinfo.port,
      );
      const peer = allocation && allocation.channelBindings[data.readUInt16BE(0)];
      if (!peer || !(allocation.permissions[peer.address] > Date.now())) return;
      allocation.sockets[0].send(data.subarray(4, 4 + length), peer.port, peer.address);
    });
  }
  return server;
}
