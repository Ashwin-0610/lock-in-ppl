import { describe, expect, it } from "vitest";
import { decryptText, encryptText, generateIdentity, importPrivate, newRoomKey, pairKey, safetyNumber, unwrapPrivate, unwrapRoomKey, wrapPrivate, wrapRoomKey } from "./crypto";

describe("e2ee", () => {
  it("two users derive the same key and can read each other's messages", async () => {
    const a = await generateIdentity(), b = await generateIdentity();
    const kA = await pairKey(await importPrivate(a.pkcs8), b.pub), kB = await pairKey(await importPrivate(b.pkcs8), a.pub);
    const m = await encryptText(kA, "hello 👋 secret");
    expect(m.iv).toMatch(/^[A-Za-z0-9+/]{16}$/);
    expect(m.ct).not.toContain("secret");
    expect(await decryptText(kB, m.ct, m.iv)).toBe("hello 👋 secret");
  });
  it("a third party cannot decrypt, and tampering is detected", async () => {
    const a = await generateIdentity(), b = await generateIdentity(), c = await generateIdentity();
    const kAB = await pairKey(await importPrivate(a.pkcs8), b.pub), kCA = await pairKey(await importPrivate(c.pkcs8), a.pub);
    const m = await encryptText(kAB, "private");
    await expect(decryptText(kCA, m.ct, m.iv)).rejects.toThrow();
    const bytes = atob(m.ct).split(""); bytes[0] = String.fromCharCode(bytes[0].charCodeAt(0) ^ 1);
    await expect(decryptText(kAB, btoa(bytes.join("")), m.iv)).rejects.toThrow();
  });
  it("private key backup needs the right passphrase", async () => {
    const a = await generateIdentity();
    const backup = await wrapPrivate(a.pkcs8, "correct horse battery", 100_000);
    expect(JSON.stringify(backup)).not.toContain("correct");
    expect(await unwrapPrivate(backup, "correct horse battery")).toEqual(a.pkcs8);
    await expect(unwrapPrivate(backup, "wrong passphrase")).rejects.toThrow("Wrong passphrase");
  });
  it("room key is shared by wrapping it per member", async () => {
    const owner = await generateIdentity(), member = await generateIdentity();
    const room = await newRoomKey(), pair = await pairKey(await importPrivate(owner.pkcs8), member.pub);
    const w = await wrapRoomKey(room, pair);
    const got = await unwrapRoomKey(w.ct, w.iv, await pairKey(await importPrivate(member.pkcs8), owner.pub));
    const msg = await encryptText(room, "to the room");
    expect(await decryptText(got, msg.ct, msg.iv)).toBe("to the room");
    expect(w.ct.length).toBeGreaterThanOrEqual(40); expect(w.ct.length).toBeLessThanOrEqual(400);
  });
  it("public keys match the database format and safety numbers are symmetric", async () => {
    const a = await generateIdentity(), b = await generateIdentity();
    expect(a.pub).toMatch(/^[A-Za-z0-9+/]{87}=$/);
    expect(await safetyNumber(a.pub, b.pub)).toBe(await safetyNumber(b.pub, a.pub));
  });
});
