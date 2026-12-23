import { getSessionUserId } from "./session";
import { verifyBearerRequest } from "./tokens";

export async function getAuthenticatedUserId(
  req: Request
): Promise<string | null> {
  if (req.headers.has("authorization")) {
    const bearer = await verifyBearerRequest(req);
    return bearer ? bearer.userId : null;
  }
  return getSessionUserId();
}
