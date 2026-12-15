import { TextField as KTextField } from "@kobalte/core/text-field";
import { Show } from "solid-js";

type Common = {
  name: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Shown under the field and makes it invalid (design-spec 6.7, 6.8, 6.4). */
  error?: string;
  disabled?: boolean;
  required?: boolean;
  /** Input limits come from the contract (02-01, section 5); typing past them is not possible (design-spec 6.10). */
  maxLength?: number;
  class?: string;
};

export type TextFieldProps = Common & {
  /** The field's label: visible, unless `labelHidden` (a settings item whose heading already names the field). */
  label: string;
  labelHidden?: boolean;
  type?: "text" | "email" | "password" | "url";
  autocomplete?: string;
  size?: "auth" | "settings" | "popup";
  placeholder?: string;
  /** Spellcheck is off for email and url already; names want it off too. */
  spellcheck?: boolean;
  /** The input, so a form can focus the first field in error after submitting. */
  ref?: (el: HTMLInputElement) => void;
};

export function TextField(props: TextFieldProps) {
  return (
    <KTextField
      class={["wt-field", props.class]}
      name={props.name}
      value={props.value}
      defaultValue={props.defaultValue}
      onChange={props.onChange}
      validationState={props.error ? "invalid" : "valid"}
      disabled={props.disabled}
      required={props.required}
    >
      <KTextField.Label class={props.labelHidden ? "wt-visually-hidden" : "wt-field__label"}>
        {props.label}
      </KTextField.Label>
      <KTextField.Input
        class={["wt-input", `wt-input--${props.size ?? "settings"}`]}
        type={props.type ?? "text"}
        autocomplete={props.autocomplete}
        ref={props.ref}
        // A string: Solid treats a boolean false as "leave the attribute out", which spellchecks.
        spellcheck={props.spellcheck === false || props.type === "email" || props.type === "url" ? "false" : undefined}
        maxlength={props.maxLength}
        placeholder={props.placeholder}
      />
      <Show when={props.error}>
        {(error) => <KTextField.ErrorMessage class="wt-field__error">{error()}</KTextField.ErrorMessage>}
      </Show>
    </KTextField>
  );
}

export type TextAreaProps = Common & {
  /** The field's name for screen readers; the window shows no label ("返信", "コメント"). */
  label: string;
  placeholder?: string;
  rows?: number;
};

/** True while an input method is composing, when Enter only confirms the conversion (design-spec 6.10). */
const composing = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229;

export function TextArea(props: TextAreaProps) {
  return (
    <KTextField
      class={["wt-field", props.class]}
      name={props.name}
      value={props.value}
      defaultValue={props.defaultValue}
      onChange={props.onChange}
      validationState={props.error ? "invalid" : "valid"}
      disabled={props.disabled}
      required={props.required}
    >
      <KTextField.TextArea
        class="wt-textarea"
        aria-label={props.label}
        placeholder={props.placeholder}
        rows={props.rows ?? 1}
        maxlength={props.maxLength}
        autoResize
        // Ctrl+Enter (⌘+Enter on a Mac) submits the field's form, through the same check as its button; Enter makes a
        // new line (design-spec 6.10).
        onKeyDown={(e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) => {
          if (e.key !== "Enter" || composing(e) || !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
      />
      <Show when={props.error}>
        {(error) => <KTextField.ErrorMessage class="wt-field__error">{error()}</KTextField.ErrorMessage>}
      </Show>
    </KTextField>
  );
}
