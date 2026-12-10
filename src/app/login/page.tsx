import { accessCode, allowedDomains, googleEnabled, hasSecrets } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  return (
    <LoginForm
      google={googleEnabled()}
      code={Boolean(accessCode())}
      domain={allowedDomains()[0] ?? ""}
      misconfigured={!googleEnabled() && !accessCode() && hasSecrets()}
    />
  );
}
