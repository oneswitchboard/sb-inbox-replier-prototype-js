import Redis from "ioredis";
import { settings } from "./config.js";

class RedisDebouncer {
  constructor(flush) {
    this.flush = flush;
    this.redis = new Redis(settings.redisUrl);
  }

  async add(sender, toNumber, text) {
    const prefix = `debounce:${sender}`;
    await this.redis.rpush(`${prefix}:texts`, text);
    await this.redis.set(`${prefix}:to`, toNumber);

    // NX = only set if not exists -> first message in this burst wins the flush
    const locked = await this.redis.set(
      `${prefix}:lock`, "1", "EX", settings.debounceSeconds, "NX"
    );

    if (locked) {
      setTimeout(() => this._fire(sender), settings.debounceSeconds * 1000);
    }
    // Otherwise a flush is already scheduled; our text was appended above
    // and will be picked up when it fires.
  }

  async _fire(sender) {
    const prefix = `debounce:${sender}`;
    const texts = await this.redis.lrange(`${prefix}:texts`, 0, -1);
    const toNumber = (await this.redis.get(`${prefix}:to`)) || "";
    await this.redis.del(`${prefix}:texts`, `${prefix}:to`, `${prefix}:lock`);

    if (texts.length) {
      await this.flush(sender, toNumber, texts.join(" | "));
    }
  }
}

export function createDebouncer(flush) {
  if (!settings.redisUrl) return null;
  return new RedisDebouncer(flush);
}
