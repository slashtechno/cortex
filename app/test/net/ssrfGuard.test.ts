import { expect, test } from "bun:test";
import { ipInBlockedRange, resolvePublicAddress, resolvesToBlockedAddress } from "../../src/net/ssrfGuard.ts";

const BLOCKED = [
  "0.0.0.0",
  "10.1.2.3",
  "100.64.0.1", // CGNAT
  "100.127.255.254",
  "127.0.0.1",
  "169.254.169.254",
  "172.16.0.1",
  "172.31.255.255",
  "192.0.0.8",
  "192.168.1.1",
  "198.18.0.1",
  "198.19.255.255",
  "224.0.0.1", // multicast
  "239.255.255.250",
  "240.0.0.1", // reserved
  "255.255.255.255",
  "::",
  "::1",
  "0:0:0:0:0:0:0:1", // expanded loopback
  "0000:0000:0000:0000:0000:0000:0000:0001",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1", // hex-mapped loopback
  "::ffff:a9fe:a9fe", // hex-mapped metadata address
  "::127.0.0.1",
  "64:ff9b::7f00:1", // NAT64 to loopback
  "2002:7f00:1::1", // 6to4 of 127.0.0.1
  "fc00::1",
  "fd12:3456::1",
  "fe80::1",
  "febf::1",
  "ff02::1",
  "2001:db8::1",
  "fe80::1%eth0", // a zone id does not hide the range
  "::ffff:10.0.0.1",
  "64:ff9b::a9fe:a9fe", // NAT64 of the metadata address
  "2002:c0a8:101::1", // 6to4 of 192.168.1.1
];

const PUBLIC = [
  "8.8.8.8",
  "1.1.1.1",
  "100.63.255.255", // just below CGNAT
  "100.128.0.1", // just above CGNAT
  "172.15.0.1",
  "172.32.0.1",
  "198.17.255.255",
  "198.20.0.1",
  "223.255.255.255",
  "::ffff:8.8.8.8",
  "::ffff:808:808",
  "64:ff9b::808:808", // NAT64 of a public address
  "2002:808:808::1", // 6to4 of a public address
  "2606:4700:4700::1111",
  "2001:4860:4860::8888",
];

test("blocks every internal, reserved and embedded-internal address", () => {
  for (const ip of BLOCKED) expect([ip, ipInBlockedRange(ip)]).toEqual([ip, true]);
});

test("allows public addresses, including the edges of blocked ranges", () => {
  for (const ip of PUBLIC) expect([ip, ipInBlockedRange(ip)]).toEqual([ip, false]);
});

test("fails closed on anything that is not an IP", () => {
  for (const bad of ["", "not-an-ip", "1.2.3", "1.2.3.256", "::g", "1:2:3:4:5:6:7:8:9", "8.8.8.8%eth0", "0x7f.0.0.1", "2130706433"]) {
    expect(ipInBlockedRange(bad)).toBe(true);
  }
});

test("resolvePublicAddress returns the literal for a public IP and strips IPv6 brackets", async () => {
  expect(await resolvePublicAddress("8.8.8.8")).toEqual({ address: "8.8.8.8", family: 4 });
  expect(await resolvePublicAddress("[2606:4700:4700::1111]")).toEqual({ address: "2606:4700:4700::1111", family: 6 });
});

test("resolvePublicAddress refuses blocked literals, loopback names and unresolvable names", async () => {
  expect(await resolvePublicAddress("169.254.169.254")).toBeNull();
  expect(await resolvePublicAddress("[::1]")).toBeNull();
  expect(await resolvePublicAddress("localhost")).toBeNull();
  expect(await resolvePublicAddress("does-not-exist.invalid")).toBeNull();
  expect(await resolvesToBlockedAddress("does-not-exist.invalid")).toBe(true);
});
