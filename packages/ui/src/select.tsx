import { space } from "virtual:wild-thread/tokens";
import { Select as KSelect } from "@kobalte/core/select";
import type { JSX } from "@solidjs/web";
import { usePortalMount } from "./context";
import { CaretIcon, CheckIcon } from "./icons";

export type SelectProps = {
  options: string[];
  value: string;
  onChange: (value: string) => void;
  /** `field`: a bordered control with its label inside ("開く環境 staging.example.com ▾"). `chip`: a filter chip. */
  appearance?: "field" | "chip";
  /** Label shown before the value (field) or used for screen readers. */
  label: string;
  /** How an option reads; the value is shown as is by default. */
  format?: (option: string) => JSX.Element;
  /** Options that are URLs or paths, which the browser must not translate (design-spec 6.10). */
  noTranslate?: (option: string) => boolean;
  class?: string;
};

export function Select(props: SelectProps) {
  const mount = usePortalMount();
  const show = (option: string) => (props.format ? props.format(option) : option);
  return (
    <KSelect<string>
      options={props.options}
      value={props.value}
      onChange={(v) => {
        if (v !== null) props.onChange(v);
      }}
      disallowEmptySelection
      gutter={space["6"]}
      placement="bottom-start"
      itemComponent={(item) => (
        <KSelect.Item
          item={item.item}
          class="wt-menu__item"
          translate={props.noTranslate?.(item.item.rawValue) ? "no" : undefined}
        >
          <KSelect.ItemLabel class="wt-menu__label">{show(item.item.rawValue)}</KSelect.ItemLabel>
          <KSelect.ItemIndicator class="wt-menu__trail">
            <CheckIcon size="small" />
          </KSelect.ItemIndicator>
        </KSelect.Item>
      )}
    >
      <KSelect.Trigger
        class={["wt-select", `wt-select--${props.appearance ?? "field"}`, props.class]}
        aria-label={props.appearance === "chip" ? props.label : undefined}
      >
        {props.appearance !== "chip" && (
          <KSelect.Label class="wt-select__label" as="span">
            {props.label}
          </KSelect.Label>
        )}
        <KSelect.Value<string> class="wt-select__value" translate={props.noTranslate?.(props.value) ? "no" : undefined}>
          {(state) => show(state.selectedOption())}
        </KSelect.Value>
        <KSelect.Icon class="wt-select__icon">
          <CaretIcon />
        </KSelect.Icon>
      </KSelect.Trigger>
      <KSelect.Portal mount={mount}>
        <KSelect.Content class="wt-menu wt-menu--admin">
          <KSelect.Listbox class="wt-menu__list" />
        </KSelect.Content>
      </KSelect.Portal>
    </KSelect>
  );
}
