"use client";

import { useActionState, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { addressDetailsPublic, suggestAddressesPublic } from "@/app/actions/address";
import { submitHomeEvaluation } from "@/app/actions/forms";
import {
  areas,
  contactMethods,
  initialFormState,
  intents,
  otherArea,
  ownsProperty,
  questions,
  type FormState,
  type Intent,
  type Question,
} from "@/lib/forms";
import { site } from "@/lib/site";
import { AddressInput } from "./address-input";
import {
  aria,
  ConsentCheckbox,
  control,
  ErrorBanner,
  Honeypot,
  PrivacyNote,
  SelectField,
  SubmitButton,
  SuccessPanel,
  TextArea,
  TextField,
  Wrapper,
} from "./fields";

const lookup = { suggest: suggestAddressesPublic, details: addressDetailsPublic };

const copy: Record<Intent, { about: string; message: string; hint: string; submit: string; done: string }> = {
  sell: {
    about: "About your home",
    message: `Anything ${site.agent.firstName} should know?`,
    hint: "Renovations, lot size, special features, why you’re moving and so on.",
    submit: "Get my home’s value",
    done: `${site.agent.firstName} will look at recent sales near your home and be in touch to confirm a few details before sending your estimate.`,
  },
  "lease-out": {
    about: "About your property",
    message: `Anything ${site.agent.firstName} should know?`,
    hint: "Utilities included, parking, laundry, tenant preferences and so on.",
    submit: "Get my rental estimate",
    done: `${site.agent.firstName} will compare recent leases near your property and be in touch with what it could rent for.`,
  },
  buy: {
    about: "What you’re looking for",
    message: `Anything ${site.agent.firstName} should know?`,
    hint: "Must-haves, schools, commute, streets you love and so on.",
    submit: "Start my home search",
    done: `${site.agent.firstName} will be in touch to talk through what you’re looking for and send homes that fit.`,
  },
  rent: {
    about: "What you’re looking for",
    message: `Anything ${site.agent.firstName} should know?`,
    hint: "Must-haves, parking, commute, who’ll be living there and so on.",
    submit: "Start my rental search",
    done: `${site.agent.firstName} will be in touch to talk through what you need and send rentals that fit.`,
  },
};

function Icon({ intent }: { intent: Intent }) {
  const paths: Record<Intent, ReactNode> = {
    sell: (
      <>
        <path d="M3 11.5 12 4l9 7.5" />
        <path d="M5.5 10v10h13V10" />
        <path d="M10 20v-5h4v5" />
      </>
    ),
    buy: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m15.5 15.5 5 5" />
      </>
    ),
    "lease-out": (
      <>
        <rect x="5" y="3" width="14" height="18" />
        <path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" />
      </>
    ),
    rent: (
      <>
        <circle cx="8" cy="15" r="4.5" />
        <path d="m11.2 11.8 8.8-8.8M16.5 6.5l2.5 2.5M14 9l2 2" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="path-icon size-7">
      {paths[intent]}
    </svg>
  );
}

function Legend({ step, children }: { step: string; children: ReactNode }) {
  return (
    <legend className="mb-5 flex items-baseline gap-3 font-display text-[28px] font-semibold leading-tight">
      <span className="font-sans text-base font-extrabold text-aqua-700">{step}</span>
      {children}
    </legend>
  );
}

/** The four big "What are you looking to do?" choices (radio buttons styled as tiles). */
function PathTiles({ value, onChange }: { value: Intent; onChange: (intent: Intent) => void }) {
  return (
    <div role="radiogroup" aria-label="What are you looking to do?" className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
      {intents.map((i) => (
        <label
          key={i.id}
          className="path-tile group relative flex cursor-pointer flex-col items-start gap-3 border-[1.5px] border-cloud-400 bg-mist-50 p-4 text-ink transition-[border-color,background-color,transform] duration-200 ease-out hover:-translate-y-0.5 hover:border-navy-900 has-[:checked]:border-aqua-500 has-[:checked]:bg-aqua-100 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-aqua-500 active:translate-y-0"
        >
          <input
            type="radio"
            name="intent"
            value={i.id}
            // Uncontrolled on purpose: React resets the form after each submit, which puts radios back to their
            // default; keeping the default in step with the chosen path means that reset can't flip it to Sell.
            defaultChecked={value === i.id}
            onChange={() => onChange(i.id)}
            className="sr-only"
          />
          <span className="text-navy-700 transition-colors group-has-[:checked]:text-aqua-700">
            <Icon intent={i.id} />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-lg font-bold">{i.label}</span>
            <span className="text-sm text-muted">{i.detail}</span>
          </span>
          <span
            aria-hidden="true"
            className="absolute right-3 top-3 grid size-5 scale-50 place-items-center rounded-full bg-aqua-500 text-white opacity-0 transition-all duration-200 group-has-[:checked]:scale-100 group-has-[:checked]:opacity-100"
          >
            <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="3.5">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </span>
        </label>
      ))}
    </div>
  );
}

/** Tick-box chips for a "pick any" question. */
function ChipGroup({ q, state }: { q: Question; state: FormState }) {
  const ticked = new Set((state.values?.[q.name] ?? "").split("|"));
  return (
    <fieldset className="flex flex-col gap-2 sm:col-span-2">
      <legend className="mb-1.5 text-sm font-bold">{q.label}</legend>
      <div className="flex flex-wrap gap-2">
        {q.options.map((o) => (
          <label key={o} className="path-chip cursor-pointer">
            <input type="checkbox" name={q.name} value={o} defaultChecked={ticked.has(o)} className="peer sr-only" />
            <span className="inline-flex min-h-10 items-center gap-1.5 border-[1.5px] border-cloud-400 bg-mist-50 px-3.5 text-sm font-semibold transition-colors hover:border-navy-900 peer-checked:border-aqua-500 peer-checked:bg-aqua-100 peer-checked:text-aqua-700 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-aqua-500 peer-checked:[&_.path-tick]:block">
              <svg viewBox="0 0 24 24" className="path-tick hidden size-3.5" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
              {o}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function HomeEvaluationForm() {
  const [state, action, pending] = useActionState(submitHomeEvaluation, initialFormState);
  const [intent, setIntent] = useState<Intent>(() => "sell");
  const [done, setDone] = useState<Intent>("sell");
  const formRef = useRef<HTMLFormElement>(null);

  // After an error, come back on the path the visitor was on.
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    const back = state.values?.intent as Intent | undefined;
    if (back && back in questions) setIntent(back);
  }

  if (state.status === "success") {
    return (
      <SuccessPanel title="Request received.">
        <p>
          {copy[done].done} Questions in the meantime? Call or text{" "}
          <a href={site.agent.phoneHref} className="font-bold underline">
            {site.agent.phone}
          </a>
          .
        </p>
      </SuccessPanel>
    );
  }

  const owns = ownsProperty(intent);
  const text = copy[intent];
  const step = (i: number): CSSProperties => ({ "--i": i }) as CSSProperties;
  const common = { state, hideOptional: true };

  return (
    <form
      ref={formRef}
      action={(data) => {
        setDone(intent);
        action(data);
      }}
      noValidate
      className="@container relative flex flex-col gap-10"
    >
      <ErrorBanner state={state} />
      <Honeypot />

      <fieldset>
        <Legend step="01">What are you looking to do?</Legend>
        <PathTiles value={intent} onChange={setIntent} />
      </fieldset>

      <fieldset>
        <Legend step="02">{text.about}</Legend>
        <p className="-mt-3 mb-5 text-sm text-muted">Only the starred fields are needed. The more you share, the sharper {site.agent.firstName}’s answer.</p>
        {/* Keyed by path so switching replays the slide-in and drops the other path's answers. */}
        <div key={intent} className="path-in grid gap-5 sm:grid-cols-2">
          {owns ? (
            <>
              <Wrapper name="address" label="Street address" required state={state} className="sm:col-span-2" hint="Start typing and pick your address.">
                <AddressInput
                  defaultValue={state.values?.address ?? ""}
                  className={control}
                  lookup={lookup}
                  inputProps={{ id: "address", name: "address", required: true, ...aria("address", state, "Start typing and pick your address.") }}
                  onPick={({ city }) => {
                    // Choose the city from the picked address; places outside the list become "Other (GTA)".
                    const select = formRef.current?.elements.namedItem("city");
                    if (!(select instanceof HTMLSelectElement) || !city) return;
                    select.value = areas.find((c) => c.toLowerCase() === city.toLowerCase()) ?? otherArea;
                  }}
                />
              </Wrapper>
              <div style={step(1)}>
                <SelectField name="city" label="City" options={areas} required {...common} />
              </div>
            </>
          ) : (
            <div style={step(0)} className="sm:col-span-2">
              <SelectField name="area" label="Area" options={areas} required {...common} hint="Where would you like to live?" />
            </div>
          )}
          {questions[intent].map((q, i) =>
            q.multiple ? (
              <div key={q.name} style={step(i + 2)} className="sm:col-span-2">
                <ChipGroup q={q} state={state} />
              </div>
            ) : (
              <div key={q.name} style={step(i + 2)}>
                <SelectField name={q.name} label={q.label} options={q.options} {...common} />
              </div>
            ),
          )}
          <div style={step(questions[intent].length + 2)} className="sm:col-span-2">
            <TextArea name="message" label={text.message} hint={text.hint} rows={4} {...common} />
          </div>
        </div>
      </fieldset>

      <fieldset>
        <Legend step="03">How to reach you</Legend>
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField name="name" label="Name" autoComplete="name" required state={state} />
          <TextField name="email" label="Email" type="email" inputMode="email" autoComplete="email" required state={state} />
          <TextField name="phone" label="Phone" type="tel" inputMode="tel" autoComplete="tel" state={state} />
          <SelectField name="contactMethod" label="Best way to reach you" options={contactMethods} state={state} />
        </div>
      </fieldset>

      <ConsentCheckbox state={state} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
        <SubmitButton pending={pending}>{text.submit}</SubmitButton>
        <PrivacyNote />
      </div>
    </form>
  );
}
