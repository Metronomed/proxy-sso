/**
 * @file Tests for the config presets
 */

import { cloudflareAccess, pomerium } from "./presets.js";

describe("cloudflareAccess", () => {
  it("builds the team-domain issuer, certs URL, and logout URL", () => {
    expect(cloudflareAccess({ team: "myteam", audience: "aud-123" })).toEqual({
      header: "cf-access-jwt-assertion",
      issuer: "https://myteam.cloudflareaccess.com",
      audience: "aud-123",
      jwksUrl: "https://myteam.cloudflareaccess.com/cdn-cgi/access/certs",
      logoutUrl: "/cdn-cgi/access/logout",
    });
  });

  it("rejects a full domain or URL in place of the team name", () => {
    expect(() => cloudflareAccess({ team: "myteam.cloudflareaccess.com", audience: "a" })).toThrow(
      "bare team name",
    );
    expect(() => cloudflareAccess({ team: "https://myteam", audience: "a" })).toThrow(
      "bare team name",
    );
  });

  it("lowercases the team, since Access issues a lowercase issuer", () => {
    expect(cloudflareAccess({ team: "MyTeam", audience: "a" }).issuer).toBe(
      "https://myteam.cloudflareaccess.com",
    );
  });

  it.each(["a@evil.com", "evil.com#", "evil.com?x", "evil.com/", "a b", " myteam", "myteam\n"])(
    "rejects the team %j",
    (team) => {
      expect(() => cloudflareAccess({ team, audience: "a" })).toThrow("bare team name");
    },
  );

  it.each(["-team", "team-", "a\\b", "myteam\nevil"])("rejects the team %j", (team) => {
    expect(() => cloudflareAccess({ team, audience: "a" })).toThrow("bare team name");
  });

  it("rejects a missing audience", () => {
    expect(() => cloudflareAccess({ team: "myteam", audience: "" })).toThrow("audience");
  });

  it.each([undefined, null, ["myteam"], 42])("rejects a team that is %p", (team) => {
    expect(() => cloudflareAccess({ team: team as never, audience: "a" })).toThrow(
      "bare team name",
    );
  });

  it.each([undefined, null, ["aud"], 42])("rejects an audience that is %p", (audience) => {
    expect(() => cloudflareAccess({ team: "myteam", audience: audience as never })).toThrow(
      "audience",
    );
  });
});

describe("pomerium", () => {
  it("uses the route host as issuer and audience", () => {
    expect(pomerium({ host: "app.example.com" })).toEqual({
      header: "x-pomerium-jwt-assertion",
      issuer: "app.example.com",
      audience: "app.example.com",
      jwksUrl: "https://app.example.com/.well-known/pomerium/jwks.json",
      logoutUrl: "/.pomerium/sign_out",
    });
  });

  it("accepts a host with a port", () => {
    expect(pomerium({ host: "app.example.com:8443" }).jwksUrl).toBe(
      "https://app.example.com:8443/.well-known/pomerium/jwks.json",
    );
  });

  it("lowercases the host in the issuer, audience, and keys URL", () => {
    expect(pomerium({ host: "App.Example.com" })).toMatchObject({
      issuer: "app.example.com",
      audience: "app.example.com",
      jwksUrl: "https://app.example.com/.well-known/pomerium/jwks.json",
    });
  });

  it.each([
    "user:pw@host",
    "host:port",
    "host:80:80",
    "..",
    "-",
    ".example.com",
    "example.com.",
    "a..b",
  ])("rejects the host %j", (host) => {
    expect(() => pomerium({ host })).toThrow("bare hostname");
  });

  it("accepts an IP address and a single-label host", () => {
    expect(pomerium({ host: "10.0.0.5:8443" }).issuer).toBe("10.0.0.5:8443");
    expect(pomerium({ host: "pomerium" }).issuer).toBe("pomerium");
  });

  it("rejects a URL in place of a host", () => {
    expect(() => pomerium({ host: "https://app.example.com" })).toThrow("bare hostname");
    expect(() => pomerium({ host: "app.example.com/path" })).toThrow("bare hostname");
    expect(() => pomerium({ host: "" })).toThrow("bare hostname");
  });

  it.each([undefined, null, ["app.example.com"], 42])("rejects a host that is %p", (host) => {
    expect(() => pomerium({ host: host as never })).toThrow("bare hostname");
  });
});
