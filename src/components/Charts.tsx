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
import { formatCOP } from "@/lib/format";
import type { MonthlySnapshot } from "@/lib/repo";

export function CategoryPie({ data }: { data: MonthlySnapshot["byCategory"] }) {
  if (!data.length) return <p className="text-sm text-slate-500 py-8 text-center">Sin gastos este mes</p>;
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="amount" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={2}>
            {data.map((entry) => <Cell key={entry.name} fill={entry.color} />)}
          </Pie>
          <Tooltip formatter={(value) => formatCOP(Number(value))} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DailyBars({ data }: { data: MonthlySnapshot["daily"] }) {
  if (!data.length) return <p className="text-sm text-slate-500 py-8 text-center">Sin movimientos este mes</p>;
  const chartData = data.map((d) => ({ ...d, label: d.date.slice(8) }));
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5eaf1" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} />
          <YAxis tick={{ fontSize: 11, fill: "#64748b" }} tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} />
          <Tooltip formatter={(value) => formatCOP(Number(value))} />
          <Bar dataKey="income" name="Ingresos" fill="#10b981" radius={[4, 4, 0, 0]} />
          <Bar dataKey="expense" name="Gastos" fill="#f97316" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
