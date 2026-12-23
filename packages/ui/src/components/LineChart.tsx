import { useId, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { cx } from "../cx.ts";
import { skinnable } from "../skin.tsx";
import { Tooltip } from "./Tooltip.tsx";

export interface LineChartSeries {
  key: string;
  label: string;
}

export interface LineChartDatum {
  /** Displayed verbatim, so calendar dates do not shift with the viewer's timezone. */
  label: string;
  /** Null means unavailable, not zero; it breaks the plotted line. */
  values: Record<string, number | null>;
}

export interface LineChartProps extends Omit<ComponentPropsWithRef<"figure">, "children"> {
  label: string;
  series: readonly LineChartSeries[];
  data: readonly LineChartDatum[];
  axisLabel: string;
}

function PlotInspection({ series, data, children }: {
  series: LineChartSeries;
  data: readonly LineChartDatum[];
  children: ReactNode;
}) {
  const tooltipId = useId();
  const [selected, setSelected] = useState(data.length - 1);
  const index = Math.max(0, Math.min(selected, data.length - 1));
  const datum = data[index];
  const value = datum?.values[series.key];
  return (
    <Tooltip
      followPointer
      className="ui-line-chart-inspection"
      tooltipId={tooltipId}
      role="group"
      tabIndex={data.length ? 0 : undefined}
      aria-label={`${series.label}: use Left and Right arrows to inspect daily values`}
      aria-describedby={tooltipId}
      data-testid={`line-chart-inspect-${series.key}`}
      content={
        <span className="ui-line-chart-tooltip" data-testid={`line-chart-hover-${series.key}`} aria-live="polite">
          <strong>{datum?.label ?? "No data"}</strong>
          <span>{series.label}: {value == null ? "Not tracked" : value.toLocaleString()}</span>
        </span>
      }
      onPointerMove={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (bounds.width > 0) {
          setSelected(Math.max(0, Math.min(data.length - 1,
            Math.round((event.clientX - bounds.left) / bounds.width * (data.length - 1)))));
        }
      }}
      onKeyDown={(event) => {
        let next: number;
        switch (event.key) {
          case "ArrowLeft": next = index - 1; break;
          case "ArrowRight": next = index + 1; break;
          case "Home": next = 0; break;
          case "End": next = data.length - 1; break;
          default: return;
        }
        event.preventDefault();
        setSelected(Math.max(0, Math.min(next, data.length - 1)));
      }}
    >
      {children}
      {datum && <span className="ui-line-chart-cursor" aria-hidden="true"
        style={{ left: `${data.length > 1 ? index * 100 / (data.length - 1) : 50}%` }} />}
    </Tooltip>
  );
}

/** Aligned small multiples share a count scale, keeping coincident and all-zero series visible. */
function LineChartBase({ label, series, data, axisLabel, className, ...rest }: LineChartProps) {
  const id = useId();
  let maximum = 0;
  for (const datum of data) {
    for (const item of series) maximum = Math.max(maximum, datum.values[item.key] ?? 0);
  }
  const ceiling = Math.max(1, maximum);
  const scaleTop = ceiling.toLocaleString();
  const scaleMiddle = (ceiling / 2).toLocaleString();
  const x = (index: number) => data.length > 1 ? index * 1000 / (data.length - 1) : 500;
  const y = (value: number) => 112 - value / ceiling * 104;
  const first = data[0]?.label;
  const last = data[data.length - 1]?.label;
  return (
    <figure className={cx("ui-line-chart", className)} aria-label={label} {...rest}>
      <ul className="ui-line-chart-series" aria-label="Chart series">
        {series.map((item, seriesIndex) => {
          let path = "";
          let connected = false;
          for (let index = 0; index < data.length; index++) {
            const value = data[index]!.values[item.key];
            if (value == null) {
              connected = false;
            } else {
              path += `${connected ? "L" : "M"}${x(index)},${y(value)} `;
              connected = true;
            }
          }
          const titleId = `${id}-${item.key}`;
          return (
            <li key={item.key} data-series={item.key} data-color={seriesIndex % 5}>
              <div className="ui-line-chart-legend" id={titleId}>
                <span className="ui-line-chart-swatch" aria-hidden="true" />{item.label}
              </div>
              <div className="ui-line-chart-scale" data-testid={`line-chart-scale-${item.key}`} aria-hidden="true">
                <span data-testid="line-chart-tick">{scaleTop}</span>
                <span data-testid="line-chart-tick">{scaleMiddle}</span>
                <span data-testid="line-chart-tick">0</span>
              </div>
              <PlotInspection series={item} data={data}>
                <svg className="ui-line-chart-plot" data-testid="line-chart-plot" viewBox="0 0 1000 120" preserveAspectRatio="none" role="img" aria-labelledby={titleId}>
                  <desc>Counts from 0 to {ceiling}. Gaps indicate unavailable data. Hover or focus the plot and use arrow keys for daily values, or open View daily data below.</desc>
                  <path className="ui-line-chart-grid" d="M0,8 H1000 M0,60 H1000 M0,112 H1000" />
                  <path className="ui-line-chart-line" d={path} vectorEffect="non-scaling-stroke" />
                  {data.map((datum, index) => {
                    const value = datum.values[item.key];
                    return value == null ? null : (
                      <line key={datum.label} className="ui-line-chart-point" data-testid="line-chart-point" x1={x(index)} x2={x(index)} y1={y(value)} y2={y(value)}
                        vectorEffect="non-scaling-stroke" data-date={datum.label} data-value={value} />
                    );
                  })}
                </svg>
              </PlotInspection>
            </li>
          );
        })}
      </ul>
      <div className="ui-line-chart-axis" aria-label={axisLabel}><span>{first}</span><span>{last}</span></div>
      <details className="ui-line-chart-details">
        <summary data-testid="line-chart-values">View daily data</summary>
        <ol className="ui-line-chart-data">
          {data.map((datum) => (
            <li key={datum.label} data-date={datum.label}>
              <strong>{datum.label}</strong>
              <dl>{series.map((item) => (
                <div key={item.key}><dt>{item.label}</dt><dd data-series={item.key}>{datum.values[item.key] == null ? "Not tracked" : datum.values[item.key]!.toLocaleString()}</dd></div>
              ))}</dl>
            </li>
          ))}
        </ol>
      </details>
    </figure>
  );
}

export const LineChart = skinnable("LineChart", LineChartBase);
