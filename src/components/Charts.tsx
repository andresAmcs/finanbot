"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "@/components/Theme";
import { formatCOP } from "@/lib/format";
import type { MonthlySnapshot } from "@/lib/repo";

function useChartPalette() {
  const { theme } = useTheme();
  return theme === "dark"
    ? {
        grid: "#263349",
        tick: "#9aa7b8",
        tooltipBg: "#111823",
        tooltipBorder: "#263349",
        tooltipText: "#e7edf5",
        income: "#34d399",
        expense: "#fb923c",
      }
    : {
        grid: "#dde2e9",
        tick: "#5b6472",
        tooltipBg: "#ffffff",
        tooltipBorder: "#dde2e9",
        tooltipText: "#111827",
        income: "#059669",
        expense: "#f97316",
      };
}

export function CategoryPie({ data }: { data: MonthlySnapshot["byCategory"] }) {
  const palette = useChartPalette();
  if (!data.length) return <p className="text-xs text-muted py-6 text-center">Sin gastos este mes</p>;
  return (
    <div className="h-52">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="amount" nameKey="name" innerRadius={45} outerRadius={76} paddingAngle={2}>
            {data.map((entry) => (
              <Cell key={entry.name} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip
            formatter={(value) => formatCOP(Number(value))}
            contentStyle={{
              background: palette.tooltipBg,
              border: `1px solid ${palette.tooltipBorder}`,
              borderRadius: 6,
              fontSize: 11,
              color: palette.tooltipText,
            }}
            itemStyle={{ color: palette.tooltipText }}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DailyBars({ data }: { data: MonthlySnapshot["daily"] }) {
  const palette = useChartPalette();
  if (!data.length) return <p className="text-xs text-muted py-6 text-center">Sin movimientos este mes</p>;
  const chartData = data.map((d) => ({ ...d, label: d.date.slice(8) }));
  return (
    <div className="h-52">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={palette.grid} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: palette.tick }} tickLine={false} axisLine={{ stroke: palette.grid }} />
          <YAxis
            tick={{ fontSize: 10, fill: palette.tick }}
            tickLine={false}
            axisLine={{ stroke: palette.grid }}
            tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
          />
          <Tooltip
            formatter={(value) => formatCOP(Number(value))}
            contentStyle={{
              background: palette.tooltipBg,
              border: `1px solid ${palette.tooltipBorder}`,
              borderRadius: 6,
              fontSize: 11,
              color: palette.tooltipText,
            }}
            labelStyle={{ color: palette.tooltipText }}
            itemStyle={{ color: palette.tooltipText }}
          />
          <Bar dataKey="income" name="Ingresos" fill={palette.income} radius={[2, 2, 0, 0]} />
          <Bar dataKey="expense" name="Gastos" fill={palette.expense} radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
