import {
  type createDOMRenderer,
  FluentProvider,
  RendererProvider,
  webDarkTheme,
  type Theme,
} from "@fluentui/react-components";
import type { ReactElement, ReactNode } from "react";

const DARK: Theme = {
  ...webDarkTheme,
  colorNeutralBackground1: "var(--ui-background)",
  colorNeutralBackground2: "var(--ui-surface)",
  colorNeutralForeground1: "var(--ui-text)",
  colorNeutralForeground2: "var(--ui-muted)",
  colorNeutralStroke2: "var(--ui-border)",
  colorBrandBackground: "var(--ui-primary)",
  colorBrandBackgroundHover: "var(--ui-primary-hover)",
  colorNeutralForegroundOnBrand: "var(--ui-on-primary)",
  colorPaletteRedForeground1: "var(--ui-error)",
  colorStrokeFocus2: "var(--ui-focus)",
  fontSizeBase300: "var(--ui-font-body)",
  fontFamilyBase: "system-ui, sans-serif",
};
interface AppThemeProps {
  readonly children: ReactNode;
  readonly renderer: ReturnType<typeof createDOMRenderer>;
}
export function AppTheme({ renderer, children }: AppThemeProps): ReactElement {
  return (
    <RendererProvider renderer={renderer}>
      <FluentProvider theme={DARK} className="bansho">
        {children}
      </FluentProvider>
    </RendererProvider>
  );
}
