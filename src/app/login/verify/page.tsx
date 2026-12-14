import QRCode from "qrcode";
import { redirect } from "next/navigation";
import { newTotpSecret, otpauthUrl, secUser, storeTotpSecret, userTotpSecret } from "@/lib/security";
import { cancelLogin, pendingUserId, recoverTwoStep, verifyCode } from "../actions";

export const dynamic = "force-dynamic";

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ error?: string; reset?: string }> }) {
  const { error, reset } = await searchParams;
  const id = await pendingUserId();
  if (!id) redirect("/login?error=timeout");
  const u = secUser(id)!;
  let secret = userTotpSecret(u);
  const enrolling = !u.totp_enabled;
  if (enrolling && !secret) {
    secret = newTotpSecret();
    storeTotpSecret(id, secret, false);
  }
  const qr = enrolling ? await QRCode.toDataURL(otpauthUrl(secret!, u.username), { margin: 1, width: 220 }) : null;
  return (
    <div className="card narrow" style={{ maxWidth: enrolling ? 520 : 420 }}>
      <h1>{enrolling ? "Set up two-step login" : "Two-step login"}</h1>
      {error === "code" && <p className="error">That code is not right, or it was already used. Wait for the next code and try again.</p>}
      {error === "recover" && <p className="error">That setup code is not right. Copy SETUP_CODE again from Railway → your app → Variables.</p>}
      {error === "recover-missing" && <p className="error">There is no SETUP_CODE in your hosting settings. Add one in Railway → your app → Variables, wait for the app to restart, then try again.</p>}
      {error === "recover-admin" && <p className="error">Only an admin can do this. Ask an admin to press Reset next to your name on the People page.</p>}
      {reset && <p className="ok">Two-step login was reset. Scan the new code below with your authenticator app.</p>}
      {enrolling ? (
        <div className="stack">
          <p>Every login now needs a code from an authenticator app on your phone. This is required by Amazon for sellers who connect their own apps.</p>
          <ol className="plain" style={{ paddingLeft: 20 }}>
            <li>Install <strong>Google Authenticator</strong> or <strong>Microsoft Authenticator</strong> on your phone (free).</li>
            <li>In the app, press <strong>+</strong> and scan this code.</li>
            <li>Type the 6-digit code it shows below.</li>
          </ol>
          <div style={{ textAlign: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr!} alt="QR code for your authenticator app" width={220} height={220} />
            <p className="hint">Can&apos;t scan? Enter this key in the app instead: <code style={{ userSelect: "all" }}>{secret!.match(/.{1,4}/g)!.join(" ")}</code></p>
          </div>
        </div>
      ) : (
        <p className="muted">Open your authenticator app and type the 6-digit code for ListFlow (it may still show as Listing App if you set it up before the new name).</p>
      )}
      <form action={verifyCode} className="stack">
        <label>6-digit code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} autoFocus required /></label>
        <button type="submit">{enrolling ? "Turn on and sign in" : "Sign in"}</button>
      </form>
      <form action={cancelLogin} style={{ marginTop: 10 }}><button className="secondary">Back</button></form>
      {!enrolling && (
        <details style={{ marginTop: 14 }}>
          <summary className="hint" style={{ cursor: "pointer" }}>Lost your phone, or ListFlow is not in your authenticator app?</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <p className="hint">Another admin can press Reset next to your name on the People page. If you are an admin, you can also use the <strong>SETUP_CODE</strong> from Railway → your app → Variables. You will then scan a new QR code.</p>
            <form action={recoverTwoStep} className="stack">
              <label>Setup code<input name="setup_code" type="password" autoComplete="off" required /></label>
              <button className="secondary" type="submit">Reset my two-step login</button>
            </form>
          </div>
        </details>
      )}
    </div>
  );
}
