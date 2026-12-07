export function resolveWebAuthnRp(request: Request): {
  rpID: string;
  rpName: string;
  expectedOrigins: string[];
} {
  const originHeader = request.headers.get("origin");
  const hostHeader =
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    "localhost:3001";
  const protoHeader =
    request.headers.get("x-forwarded-proto") ||
    (hostHeader.startsWith("localhost") || hostHeader.startsWith("127.0.0.1")
      ? "http"
      : "https");

  const hostname = hostHeader.split(":")[0].toLowerCase();
  const derivedOrigin = originHeader || `${protoHeader}://${hostHeader}`;

  const expectedOrigins = Array.from(
    new Set([derivedOrigin, `${protoHeader}://${hostHeader}`])
  );

  return {
    rpID: hostname,
    rpName: "Invoice & Payoneer Admin Portal",
    expectedOrigins,
  };
}
