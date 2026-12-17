import { useEffect, useRef } from 'react';
import ApexCharts, { ApexOptions } from 'apexcharts';
import { useTheme } from '../../contexts/ThemeContext';

export interface ApexChartProps {
  type: 'area' | 'bar' | 'line' | 'donut';
  series: ApexOptions['series'];
  options: ApexOptions;
  height?: number;
}

export function ApexChart({ type, series, options, height = 280 }: ApexChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ApexCharts | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const merged: ApexOptions = {
      ...options,
      chart: {
        type,
        height,
        background: 'transparent',
        toolbar: { show: false },
        fontFamily: 'inherit',
        ...options.chart,
      },
      theme: {
        mode: theme,
      },
      grid: {
        borderColor: theme === 'dark' ? 'rgba(255,255,255,0.08)' : '#e7e3ef',
        strokeDashArray: 4,
        ...options.grid,
      },
      series,
    };

    const instance = new ApexCharts(el, merged);
    chartRef.current = instance;
    instance.render();

    return () => {
      instance.destroy();
      chartRef.current = null;
    };
  }, [type, series, options, height, theme]);

  return <div ref={containerRef} className="w-full min-h-[200px]" />;
}
