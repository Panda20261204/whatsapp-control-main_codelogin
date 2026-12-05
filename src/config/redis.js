const Redis = require("redis");
const { getModule } = require("../utils/logger");
const logger = getModule("redis");

let client = null;
let connectingPromise = null;
let reconnectTimer = null;

function scheduleReconnect() {
  if (reconnectTimer || connectingPromise || client?.isReady) return;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect().catch(() => {
      // connect() schedules the next retry after resetting the failed client.
    });
  }, 5000);
}

/**
 * Connect to Redis
 */
async function connect() {
  if (client?.isReady) return client;
  if (connectingPromise) return connectingPromise;

  if (client && !client.isOpen) {
    try {
      client.destroy();
    } catch (error) {
      logger.warn("Failed to destroy stale Redis client:", error);
    }
    client = null;
  }

  const nextClient = Redis.createClient({
    url: `redis://${process.env.REDIS_HOST || "localhost"}:${process.env.REDIS_PORT || 6379}`,
    password: process.env.REDIS_PASSWORD,
  });

  nextClient.on("error", (err) => {
    logger.error("Redis error:", err);
  });

  nextClient.on("connect", () => {
    logger.info("Connected to Redis");
  });

  nextClient.on("end", () => {
    if (client === nextClient) {
      client = null;
      scheduleReconnect();
    }
  });

  client = nextClient;
  connectingPromise = nextClient
    .connect()
    .then(() => nextClient)
    .catch((error) => {
      logger.error("Redis connection error:", error);
      if (client === nextClient) client = null;
      try {
        nextClient.destroy();
      } catch (destroyError) {
        logger.warn("Failed to destroy Redis client after connection error:", destroyError);
      }
      throw error;
    })
    .finally(() => {
      connectingPromise = null;
      if (!client) scheduleReconnect();
    });

  return connectingPromise;
}

/**
 * Get Redis client
 * @returns {Redis} Redis client
 */
function getClient() {
  if (!client?.isReady) {
    throw new Error("Redis client is not connected. Call connect() first.");
  }
  return client;
}

// Initialize client on module load
connect().catch((error) => {
  logger.error("Failed to initialize Redis:", error);
});

module.exports = {
  connect,
  getClient,
};
