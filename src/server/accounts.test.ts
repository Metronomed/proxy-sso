/**
 * @file Tests for the account rules
 */

import {
  findProxyAccount,
  linkProxyAccount,
  unlinkProxyAccount,
  type IProxyAccount,
  type IProxyAccountStore,
} from "./accounts.js";
import { startFreshLogInterval } from "./test-clock.js";

/** In-memory account with an email. */
interface ITestAccount extends IProxyAccount {
  /** Primary key. */
  id: number;
  /** Lowercased account email. */
  email: string;
}

/** An array-backed store and its rows. */
interface ITestStore {
  /** The store under test. */
  store: IProxyAccountStore<ITestAccount>;
  /** Backing rows. */
  accounts: ITestAccount[];
  /** Adds an account and returns it. */
  add: (email: string, proxySub?: string | null, isDeactivated?: boolean) => ITestAccount;
}

/**
 * Builds an empty store that behaves like a SQL adapter.
 * @returns the store and helpers
 */
function createStore(): ITestStore {
  const accounts: ITestAccount[] = [];
  const store: IProxyAccountStore<ITestAccount> = {
    findBySub: (sub) => accounts.find((account) => account.proxySub === sub),
    findByEmail: (email) => accounts.find((account) => account.email === email),
    linkSubIfUnlinked: (accountId, sub) => {
      const account = accounts.find((row) => row.id === accountId);
      if (account?.proxySub !== null) return false;
      account.proxySub = sub;
      return true;
    },
    unlinkSub: (accountId) => {
      const account = accounts.find((row) => row.id === accountId);
      if (!account?.proxySub) return false;
      account.proxySub = null;
      return true;
    },
  };
  const add = (email: string, proxySub: string | null = null, isDeactivated = false) => {
    const account = { id: accounts.length + 1, email, proxySub, isDeactivated };
    accounts.push(account);
    return account;
  };
  return { store, accounts, add };
}

/**
 * Wraps a store so a second account taking a subject throws, like a unique proxy_sub index.
 * @param testStore - the store and rows to wrap
 * @returns a store whose link write enforces unique subjects
 */
function withUniqueSub(testStore: ITestStore): IProxyAccountStore<ITestAccount> {
  return {
    ...testStore.store,
    linkSubIfUnlinked: (accountId, sub) => {
      if (testStore.accounts.some((account) => account.proxySub === sub)) {
        throw new Error("UNIQUE constraint failed: users.proxy_sub");
      }
      return testStore.store.linkSubIfUnlinked(accountId, sub);
    },
  };
}

beforeEach(() => {
  startFreshLogInterval();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("findProxyAccount", () => {
  it("matches a linked subject even when the email differs", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example", "sub-alice");
    const found = await findProxyAccount(store, { sub: "sub-alice", email: "alice@idp.example" });
    expect(found?.id).toBe(alice.id);
  });

  it("prefers the linked account over an email match", async () => {
    const { store, add } = createStore();
    add("alice@idp.example");
    const linked = add("alice@app.example", "sub-alice");
    const found = await findProxyAccount(store, { sub: "sub-alice", email: "alice@idp.example" });
    expect(found?.id).toBe(linked.id);
  });

  it("falls back to an email match for an unlinked subject", async () => {
    const { store, add } = createStore();
    const alice = add("alice@example.com");
    const found = await findProxyAccount(store, { sub: "sub-new", email: "alice@example.com" });
    expect(found?.id).toBe(alice.id);
  });

  it("ignores an email match on an account linked to a different subject", async () => {
    const { store, add } = createStore();
    add("alice@example.com", "sub-original");
    const found = await findProxyAccount(store, { sub: "sub-other", email: "alice@example.com" });
    expect(found).toBeUndefined();
  });

  it("skips a deactivated linked account rather than falling back to email", async () => {
    const { store, add } = createStore();
    add("alice@app.example", "sub-alice", true);
    add("alice@idp.example");
    const found = await findProxyAccount(store, { sub: "sub-alice", email: "alice@idp.example" });
    expect(found).toBeUndefined();
  });

  it("skips a deactivated email match", async () => {
    const { store, add } = createStore();
    add("alice@example.com", null, true);
    const found = await findProxyAccount(store, { sub: "sub-new", email: "alice@example.com" });
    expect(found).toBeUndefined();
  });

  it("matches nothing for an unlinked subject without an email", async () => {
    const { store, add } = createStore();
    add("alice@example.com");
    expect(await findProxyAccount(store, { sub: "sub-new", email: undefined })).toBeUndefined();
  });

  it("warns when nothing matches", async () => {
    const { store } = createStore();
    expect(await findProxyAccount(store, { sub: "sub-new", email: undefined })).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("no active account"));
  });

  it("matches nothing for an empty subject, even against an empty stored link", async () => {
    const { store, add } = createStore();
    add("alice@example.com", "");
    expect(await findProxyAccount(store, { sub: "", email: "alice@example.com" })).toBeUndefined();
  });

  it("leaves an email-matched account unlinked", async () => {
    const { store, add } = createStore();
    const alice = add("alice@example.com");
    await findProxyAccount(store, { sub: "sub-new", email: "alice@example.com" });
    expect(alice.proxySub).toBeNull();
  });

  it("treats an empty email like a missing one", async () => {
    const { store, add } = createStore();
    add("");
    expect(await findProxyAccount(store, { sub: "sub-new", email: "" })).toBeUndefined();
  });

  it("rejects rather than matching when the store fails", async () => {
    const { store, add } = createStore();
    add("alice@example.com");
    const failingStore = { ...store, findBySub: () => Promise.reject(new Error("db down")) };
    const identity = { sub: "sub-new", email: "alice@example.com" };
    await expect(findProxyAccount(failingStore, identity)).rejects.toThrow("db down");
  });

  it("warns once when the same visitor keeps matching nothing", async () => {
    const { store } = createStore();
    await findProxyAccount(store, { sub: "sub-new", email: undefined });
    await findProxyAccount(store, { sub: "sub-new", email: undefined });
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("works with an async store", async () => {
    const { store, add } = createStore();
    const alice = add("alice@example.com");
    const asyncStore: IProxyAccountStore<typeof alice> = {
      findBySub: (sub) => Promise.resolve(store.findBySub(sub)),
      findByEmail: (email) => Promise.resolve(store.findByEmail(email)),
      linkSubIfUnlinked: (id, sub) => Promise.resolve(store.linkSubIfUnlinked(id, sub)),
      unlinkSub: (id) => Promise.resolve(store.unlinkSub(id)),
    };
    const found = await findProxyAccount(asyncStore, { sub: "s", email: "alice@example.com" });
    expect(found?.id).toBe(alice.id);
  });
});

describe("linkProxyAccount", () => {
  it("links an identity that reaches no other account", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example");
    const identity = { sub: "sub-alice", email: "alice@idp.example" };
    expect(await linkProxyAccount(store, alice.id, identity)).toBe(true);
    expect(alice.proxySub).toBe("sub-alice");
  });

  it("links an identity without an email", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example");
    expect(await linkProxyAccount(store, alice.id, { sub: "sub-alice", email: undefined })).toBe(
      true,
    );
    expect(alice.proxySub).toBe("sub-alice");
  });

  it("links an identity whose email matches the same account", async () => {
    const { store, add } = createStore();
    const alice = add("alice@example.com");
    const identity = { sub: "sub-alice", email: "alice@example.com" };
    expect(await linkProxyAccount(store, alice.id, identity)).toBe(true);
    expect(alice.proxySub).toBe("sub-alice");
  });

  it("refuses an identity whose email matches another account", async () => {
    const { store, add } = createStore();
    const alice = add("alice@idp.example");
    const bob = add("bob@app.example");
    const identity = { sub: "sub-alice", email: "alice@idp.example" };
    expect(await linkProxyAccount(store, bob.id, identity)).toBe(false);
    expect(bob.proxySub).toBeNull();
    expect((await findProxyAccount(store, identity))?.id).toBe(alice.id);
  });

  it("refuses an identity whose email matches a deactivated account", async () => {
    const { store, add } = createStore();
    add("old@idp.example", null, true);
    const current = add("new@app.example");
    const identity = { sub: "sub-old", email: "old@idp.example" };
    expect(await linkProxyAccount(store, current.id, identity)).toBe(false);
  });

  it("never moves a subject already linked to another account", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example", "sub-alice");
    const bob = add("bob@app.example");
    expect(await linkProxyAccount(store, bob.id, { sub: "sub-alice", email: undefined })).toBe(
      false,
    );
    expect(alice.proxySub).toBe("sub-alice");
    expect(bob.proxySub).toBeNull();
  });

  it("never moves a subject linked to a deactivated account", async () => {
    const { store, add } = createStore();
    const old = add("alice@old.example", "sub-alice", true);
    const current = add("alice@app.example");
    expect(await linkProxyAccount(store, current.id, { sub: "sub-alice", email: undefined })).toBe(
      false,
    );
    expect(old.proxySub).toBe("sub-alice");
    expect(current.proxySub).toBeNull();
  });

  it("never replaces an account's existing link", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example", "sub-old");
    expect(await linkProxyAccount(store, alice.id, { sub: "sub-new", email: undefined })).toBe(
      false,
    );
    expect(alice.proxySub).toBe("sub-old");
  });

  it("is a no-op when the account is already linked to the same subject", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example", "sub-alice");
    expect(await linkProxyAccount(store, alice.id, { sub: "sub-alice", email: undefined })).toBe(
      false,
    );
    expect(alice.proxySub).toBe("sub-alice");
  });

  it("refuses an identity whose email matches an account linked to another subject", async () => {
    const { store, add } = createStore();
    add("alice@idp.example", "sub-original");
    const bob = add("bob@app.example");
    const identity = { sub: "sub-alice", email: "alice@idp.example" };
    expect(await linkProxyAccount(store, bob.id, identity)).toBe(false);
    expect(bob.proxySub).toBeNull();
  });

  it("ignores an empty email when checking for another account", async () => {
    const { store, add } = createStore();
    add("");
    const bob = add("bob@app.example");
    expect(await linkProxyAccount(store, bob.id, { sub: "sub-bob", email: "" })).toBe(true);
  });

  it("refuses an empty subject", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example");
    expect(await linkProxyAccount(store, alice.id, { sub: "", email: undefined })).toBe(false);
    expect(alice.proxySub).toBeNull();
  });

  it("returns false for an unknown account", async () => {
    const { store, add } = createStore();
    add("alice@app.example");
    expect(await linkProxyAccount(store, 999, { sub: "sub-alice", email: undefined })).toBe(false);
  });

  it("leaves checking that the account is active to the caller", async () => {
    const { store, add } = createStore();
    const former = add("former@app.example", null, true);
    const identity = { sub: "sub-former", email: undefined };
    expect(await linkProxyAccount(store, former.id, identity)).toBe(true);
    expect(await findProxyAccount(store, identity)).toBeUndefined();
  });

  it("logs a link by account, without the subject or email", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example");
    await linkProxyAccount(store, alice.id, { sub: "sub-alice", email: "alice@idp.example" });
    expect(console.info).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`account ${alice.id}`),
    );
    const logged = vi.mocked(console.info).mock.calls.flat().join("\n");
    expect(logged).not.toContain("sub-alice");
    expect(logged).not.toContain("alice@idp.example");
  });

  it("logs nothing when a link is refused", async () => {
    const { store, add } = createStore();
    add("alice@app.example", "sub-alice");
    const bob = add("bob@app.example");
    await linkProxyAccount(store, bob.id, { sub: "sub-alice", email: undefined });
    expect(console.info).not.toHaveBeenCalled();
  });

  it("links one subject to at most one account when two logins race", async () => {
    const testStore = createStore();
    const alice = testStore.add("alice@app.example");
    const bob = testStore.add("bob@app.example");
    const store = withUniqueSub(testStore);
    const identity = { sub: "sub-shared", email: undefined };
    const results = await Promise.allSettled([
      linkProxyAccount(store, alice.id, identity),
      linkProxyAccount(store, bob.id, identity),
    ]);
    expect(results[0]).toEqual({ status: "fulfilled", value: true });
    expect(results[1]?.status).toBe("rejected");
    expect(alice.proxySub).toBe("sub-shared");
    expect(bob.proxySub).toBeNull();
  });

  it("rejects when the store fails, rather than reporting a link", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example");
    const failingStore = { ...store, findBySub: () => Promise.reject(new Error("db down")) };
    const identity = { sub: "sub-alice", email: undefined };
    await expect(linkProxyAccount(failingStore, alice.id, identity)).rejects.toThrow("db down");
    expect(alice.proxySub).toBeNull();
  });

  it("reports no link when the store's conditional write changes nothing", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example");
    const racingStore = { ...store, linkSubIfUnlinked: () => false };
    expect(await linkProxyAccount(racingStore, alice.id, { sub: "s", email: undefined })).toBe(
      false,
    );
  });
});

describe("unlinkProxyAccount", () => {
  it("removes a link so the identity no longer signs in", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example", "sub-alice");
    expect(await unlinkProxyAccount(store, alice.id)).toBe(true);
    expect(alice.proxySub).toBeNull();
    expect(await findProxyAccount(store, { sub: "sub-alice", email: undefined })).toBeUndefined();
  });

  it("lets a password login link a new subject after a stale link is removed", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example", "sub-old");
    await unlinkProxyAccount(store, alice.id);
    expect(await linkProxyAccount(store, alice.id, { sub: "sub-new", email: undefined })).toBe(
      true,
    );
    expect(alice.proxySub).toBe("sub-new");
  });

  it("frees a deactivated account's subject for a new account", async () => {
    const { store, add } = createStore();
    const old = add("alice@old.example", "sub-alice", true);
    const current = add("alice@app.example");
    await unlinkProxyAccount(store, old.id);
    expect(await linkProxyAccount(store, current.id, { sub: "sub-alice", email: undefined })).toBe(
      true,
    );
  });

  it("returns an unlinked account to email matching, for any subject", async () => {
    const { store, add } = createStore();
    const alice = add("alice@example.com", "sub-alice");
    await unlinkProxyAccount(store, alice.id);
    const found = await findProxyAccount(store, { sub: "sub-other", email: "alice@example.com" });
    expect(found?.id).toBe(alice.id);
  });

  it("keeps a deactivated account out of email matching after unlinking", async () => {
    const { store, add } = createStore();
    const former = add("former@example.com", "sub-former", true);
    await unlinkProxyAccount(store, former.id);
    const identity = { sub: "sub-former", email: "former@example.com" };
    expect(await findProxyAccount(store, identity)).toBeUndefined();
  });

  it("returns false for an account with no link", async () => {
    const { store, add } = createStore();
    const alice = add("alice@app.example");
    expect(await unlinkProxyAccount(store, alice.id)).toBe(false);
  });
});
