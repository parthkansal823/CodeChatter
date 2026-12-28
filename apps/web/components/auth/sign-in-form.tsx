"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { PasswordInput } from "@/components/auth/password-input";
import { SocialButtons } from "@/components/auth/social-buttons";
import { SubmitButton } from "@/components/auth/submit-button";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { TryDemoButton } from "@/components/marketing/try-demo-button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { domainOf, ssoFor, ssoProblem, startSso } from "@/lib/sso";
import { tooManyTries } from "@/lib/too-many-tries";

const Schema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
});
type Values = z.infer<typeof Schema>;

export function SignInForm({
  returnTo,
  google,
  github,
  showUnconfigured,
  problem,
}: {
  returnTo: string;
  /** The code a sign-in through another site came back with. */
  problem?: string;
  google: boolean;
  github: boolean;
  showUnconfigured: boolean;
}) {
  const router = useRouter();
  // No default values: they'd be put over what someone typed before the page's script came.
  const form = useForm<Values>({ resolver: zodResolver(Schema) });
  const { errors, isSubmitting } = form.formState;
  const [leaving, setLeaving] = useState(false);
  const [tried, setTried] = useState(false);

  async function singleSignOn() {
    setTried(true);
    form.clearErrors();
    const email = form.getValues("email").trim();
    if (!z.email().safeParse(email).success) {
      form.setError("email", { message: "Enter your work email first, then choose single sign-on." }, { shouldFocus: true });
      return;
    }
    setLeaving(true);
    try {
      const { sso } = await ssoFor(domainOf(email));
      if (sso) return await startSso({ providerId: sso.providerId, returnTo, errorPage: `/sign-in${returnTo !== "/dashboard" ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`, email });
      form.setError("root", { message: `No organisation here has single sign-on for ${domainOf(email)}. Sign in with your password or another account.` });
    } catch (error) {
      form.setError("root", { message: error instanceof ApiError ? error.detail : "Couldn't open single sign-on. Try again." });
    }
    setLeaving(false);
  }

  async function onSubmit(values: Values) {
    setTried(true);
    const { error } = await authClient.signIn.email({ ...values, callbackURL: returnTo, rememberMe: true });
    if (!error) {
      router.replace(returnTo as never);
      router.refresh();
      return;
    }
    if (error.code === "EMAIL_NOT_VERIFIED") {
      router.push(`/verify-email?email=${encodeURIComponent(values.email)}` as never);
      return;
    }
    form.setError("root", {
      type: error.code,
      message:
        tooManyTries(error) ??
        (error.code === "INVALID_EMAIL_OR_PASSWORD" ? "That email and password don't match." : (error.message ?? "Couldn't sign in. Try again.")),
    });
  }

  return (
    <>
      <h1 className="font-wide text-[28px] leading-tight font-semibold tracking-[-0.025em]">Welcome back</h1>
      <p className="mt-2 text-muted-foreground">Sign in to pick up where you left off.</p>

      <div className="mt-8">
        <SocialButtons google={google} github={github} returnTo={returnTo} showUnconfigured={showUnconfigured} />
      </div>

      <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="mt-5">
        <FieldGroup className="gap-4">
          <Field data-invalid={Boolean(errors.email)}>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              className="h-10"
              aria-invalid={Boolean(errors.email)}
              {...form.register("email")}
            />
            <FieldError errors={[errors.email]} />
          </Field>
          <Field data-invalid={Boolean(errors.password)}>
            <div className="flex items-center">
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Link href="/forgot-password" className="ml-auto text-xs text-muted-foreground hover:text-foreground">
                Forgot password?
              </Link>
            </div>
            <PasswordInput
              id="password"
              autoComplete="current-password"
              placeholder="Your password"
              className="h-10"
              aria-invalid={Boolean(errors.password)}
              {...form.register("password")}
            />
            <FieldError errors={[errors.password]} />
          </Field>
          {errors.root ? (
            <Banner kind="destructive" role="alert">{errors.root.type === "SSO_REQUIRED" ? ssoProblem("SSO_REQUIRED") : errors.root.message}</Banner>
          ) : problem && !tried ? (
            <Banner kind="destructive" role="alert">{ssoProblem(problem)}</Banner>
          ) : null}
          <SubmitButton variant={errors.root?.type === "SSO_REQUIRED" ? "outline" : "brand"} className="mt-1 h-10 w-full max-sm:h-11" disabled={isSubmitting || leaving}>
            {isSubmitting ? "Signing in…" : "Sign in"}
          </SubmitButton>
          <Button type="button" variant={errors.root?.type === "SSO_REQUIRED" ? "brand" : "outline"} className="-mt-1 h-10 w-full max-sm:h-11" disabled={isSubmitting || leaving} onClick={() => void singleSignOn()}>
            <KeyRound aria-hidden /> {leaving ? "Opening…" : "Single sign-on"}
          </Button>
        </FieldGroup>
      </form>

      <p className="mt-8 text-center text-muted-foreground">
        New to CodeChatter?{" "}
        <Link
          href={`/sign-up${returnTo !== "/dashboard" ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}` as never}
          className="font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
        >
          Create an account
        </Link>
      </p>
      <div className="mt-3 flex justify-center">
        <TryDemoButton size="sm" variant="ghost" label="Just looking? Try the demo" />
      </div>
    </>
  );
}
