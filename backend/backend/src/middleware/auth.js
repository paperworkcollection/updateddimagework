import jwt from "jsonwebtoken";
import { prisma } from "../db.js";

export async function authenticate(req, res, next) {
  let payload;
  try {
    const header = req.headers.authorization || "";
    let token = header.startsWith("Bearer ") ? header.slice(7) : null;
    // Restore only on this endpoint. All other APIs still require a bearer token.
    if (!token && req.method === "GET" && req.path === "/auth/me") {
      token = (req.headers.cookie || "").match(/(?:^|;\s*)pw_resume=([^;]+)/)?.[1];
      req.resumeToken = token;
    }
    if (!token) return res.status(401).json({ error: "Authentication required" });

    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
  try {
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.active) return res.status(401).json({ error: "Account unavailable" });

    req.user = { id: user.id, name: user.name, email: user.email, role: user.role, storeId: user.storeId };
  } catch {
    return res.status(503).json({ error: "Unable to check account. Please retry." });
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "SUPER_ADMIN") return res.status(403).json({ error: "Super Admin access required" });
  next();
}
