import React, { useEffect, useMemo, useState } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

// ===================== Utilidades =====================
const currency = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

const MONTHS_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const DAYS_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function fmtMoney(n) {
  return currency.format(Math.round(n || 0));
}

function ymd(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
    .toISOString()
    .slice(0, 10);
}

function ymKey(y, m) {
  const mm = (m + 1).toString().padStart(2, "0");
  return `${y}-${mm}`; // YYYY-MM
}

function startOfMonth(y, m) {
  return new Date(y, m, 1);
}

function daysInMonth(y, m) {
  return new Date(y, m + 1, 0).getDate();
}

function buildMonthMatrix(y, m) {
  // 6 semanas x 7 días (puede tener nulls)
  const first = startOfMonth(y, m);
  const firstDow = first.getDay(); // 0..6 Dom..Sáb
  const total = daysInMonth(y, m);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const dayNum = i - firstDow + 1;
    if (dayNum < 1 || dayNum > total) cells.push(null);
    else cells.push(new Date(y, m, dayNum));
  }
  const weeks = [];
  for (let w = 0; w < 6; w++) weeks.push(cells.slice(w * 7, w * 7 + 7));
  return weeks;
}

// ===================== Tipos de datos =====================
// workDay: { id, date:'YYYY-MM-DD', typeId, isHoliday }
// expense: { id, month:'YYYY-MM', concept, amount, kind:'Fijo'|'Variable', recurring:bool, paid:bool }
// loan:    { id, person, amount, date:'YYYY-MM-DD', settled:bool }
// dayType: { id, name, place, rate }
// profile: { fullName, cedula, signatureDataUrl, invoiceTemplate }
// user:    { id, email, password, profile, workDays, expenses, loans, dayTypes }

const STORAGE_KEY = "miNomina_v2";

function defaultInvoiceTemplate() {
  return `Yo, {fullName}, identificado(a) con C.C. {cedula}, presento cuenta de cobro por los servicios prestados durante {monthName} de {year}. Valor total: {totalIngresos}.`;
}

function initialUser(email, password) {
  return {
    id: crypto.randomUUID(),
    email,
    password,
    profile: {
      fullName: "",
      cedula: "",
      signatureDataUrl: "",
      invoiceTemplate: defaultInvoiceTemplate(),
    },
    workDays: [],
    expenses: [],
    loans: [],
    dayTypes: [
      { id: crypto.randomUUID(), name: "Medio tiempo", place: "", rate: 30150 },
      { id: crypto.randomUUID(), name: "Tiempo completo", place: "", rate: 60300 },
    ],
  };
}

function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { users: [], currentUserId: null };
    return JSON.parse(raw);
  } catch (e) {
    return { users: [], currentUserId: null };
  }
}

function saveAll(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

// ===================== App (con login/perfil) =====================
export default function App() {
  const today = new Date();
  const [all, setAll] = useState(loadAll);
  const [view, setView] = useState("app"); // "app" | "profile" | "login"
  useEffect(() => saveAll(all), [all]);

  const currentUser = all.users.find((u) => u.id === all.currentUserId) || null;

  if (!currentUser || view === "login") {
    return (
      <AuthScreen
        users={all.users}
        onLogin={(user) => setAll((s) => ({ ...s, currentUserId: user.id }))}
        onRegister={(email, pass) =>
          setAll((s) => {
            const u = initialUser(email, pass);
            return { ...s, users: [...s.users, u], currentUserId: u.id };
          })
        }
      />
    );
  }

  return (
    <MainApp
      user={currentUser}
      onChange={(u) =>
        setAll((s) => ({
          ...s,
          users: s.users.map((x) => (x.id === u.id ? u : x)),
        }))
      }
      onLogout={() => setAll((s) => ({ ...s, currentUserId: null }))}
      goProfile={() => setView("profile")}
      goApp={() => setView("app")}
      view={view}
      today={today}
    />
  );
}

// ===================== MainApp (UI principal) =====================
function MainApp({ user, onChange, onLogout, goProfile, goApp, view, today }) {
  const [ym, setYm] = useState({ year: today.getFullYear(), month: today.getMonth() });
  const currentMonth = ymKey(ym.year, ym.month);

  // Derivados
  const monthWorkDays = useMemo(
    () => user.workDays.filter((d) => d.date.slice(0, 7) === currentMonth),
    [user.workDays, currentMonth]
  );
  const monthExpenses = useMemo(
    () => user.expenses.filter((e) => e.month === currentMonth),
    [user.expenses, currentMonth]
  );
  const monthWorkDaysVal = useMemo(
    () => monthWorkDays.map((d) => ({ ...d, __value: getDayValue(user, d) })),
    [monthWorkDays, user.dayTypes]
  );

  const ingresos = monthWorkDaysVal.reduce((acc, d) => acc + d.__value, 0);
  const gastos = monthExpenses.reduce((acc, e) => acc + (e.amount || 0), 0);
  const balance = ingresos - gastos;

  // Mutadores
  function updateUser(partial) {
    onChange({ ...user, ...partial });
  }

  function addWorkDay({ date, typeId, isHoliday }) {
    const item = { id: crypto.randomUUID(), date, typeId, isHoliday: !!isHoliday };
    updateUser({ workDays: [item, ...user.workDays] });
  }

  function addExpense({ concept, amount, kind, recurring }) {
    const item = {
      id: crypto.randomUUID(),
      month: currentMonth,
      concept,
      amount: Number(amount) || 0,
      kind: kind || "Variable",
      recurring: !!recurring,
      paid: false,
    };
    updateUser({ expenses: [item, ...user.expenses] });
  }

  function toggleExpensePaid(id) {
    updateUser({
      expenses: user.expenses.map((e) => (e.id === id ? { ...e, paid: !e.paid } : e)),
    });
  }

  function addRecurringForMonth() {
    const rec = user.expenses.filter((e) => e.recurring);
    const exists = new Set(monthExpenses.map((e) => e.concept + "|" + e.amount));
    const toAdd = rec
      .filter((e) => !exists.has(e.concept + "|" + e.amount))
      .map((e) => ({ ...e, id: crypto.randomUUID(), month: currentMonth, paid: false }));
    if (toAdd.length) updateUser({ expenses: [...toAdd, ...user.expenses] });
  }

  function addLoan({ person, amount }) {
    const item = {
      id: crypto.randomUUID(),
      person,
      amount: Number(amount) || 0,
      date: ymd(new Date()),
      settled: false,
    };
    updateUser({ loans: [item, ...user.loans] });
  }
  function settleLoan(id) {
    updateUser({ loans: user.loans.map((l) => (l.id === id ? { ...l, settled: !l.settled } : l)) });
  }

  function createDayType({ name, place, rate }) {
    const t = { id: crypto.randomUUID(), name, place, rate: Number(rate) || 0 };
    updateUser({ dayTypes: [t, ...user.dayTypes] });
  }
  function deleteDayType(id) {
    updateUser({ dayTypes: user.dayTypes.filter((t) => t.id !== id) });
  }

  function generatePDF() {
    const doc = new jsPDF();
    const monthName = MONTHS_ES[ym.month];
    const y = ym.year;

    // Header
    doc.setFontSize(18);
    doc.text("Cuenta de Cobro", 14, 18);
    doc.setFontSize(11);
    doc.text(`${monthName} ${y}`, 14, 26);

    // Datos usuario
    const { fullName, cedula, signatureDataUrl, invoiceTemplate } = user.profile;
    doc.setFontSize(11);
    doc.text(`Nombre: ${fullName || "(sin nombre)"}`, 14, 36);
    doc.text(`C.C.: ${cedula || "(sin cédula)"}`, 14, 42);

    const tp = (invoiceTemplate || defaultInvoiceTemplate())
      .replaceAll("{fullName}", fullName || "")
      .replaceAll("{cedula}", cedula || "")
      .replaceAll("{monthName}", monthName)
      .replaceAll("{year}", String(y))
      .replaceAll("{totalIngresos}", fmtMoney(ingresos));
    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(tp, 180), 14, 52);

    // Tabla días trabajados
    const rows = monthWorkDays
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((d) => {
        const t = user.dayTypes.find((x) => x.id === d.typeId);
        return [new Date(d.date).toLocaleDateString("es-CO"), t ? t.name : "(tipo eliminado)", fmtMoney(getDayValue(user, d))];
      });

    autoTable(doc, {
      head: [["Fecha", "Tipo", "Valor"]],
      body: rows,
      startY: 70,
      styles: { fontSize: 9 },
      headStyles: { fillColor: [20, 23, 31] },
    });

    // Resumen
    const endY = doc.lastAutoTable?.finalY || 70;
    doc.setFontSize(11);
    doc.text(`Ingresos: ${fmtMoney(ingresos)}`, 14, endY + 10);
    doc.text(`Gastos: ${fmtMoney(gastos)}`, 14, endY + 16);
    doc.text(`Balance: ${fmtMoney(balance)}`, 14, endY + 22);

    // Firma
    if (signatureDataUrl) {
      try {
        doc.addImage(signatureDataUrl, "PNG", 140, endY + 4, 50, 20);
        doc.text("Firma", 160, endY + 28);
      } catch (e) {}
    }

    doc.save(`Cuenta_de_Cobro_${monthName}_${y}.pdf`);
  }

  // Vista de perfil
  if (view === "profile") {
    return (
      <div className="min-h-screen bg-[#F6F2EA] text-slate-900 p-4 md:p-8">
        <header className="max-w-6xl mx-auto flex items-center justify-between mb-6">
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">Perfil de usuario</h1>
          <div className="flex items-center gap-2 text-sm">
            <button className="px-3 py-1 rounded-lg border" onClick={goApp}>Volver</button>
            <button className="px-3 py-1 rounded-lg border" onClick={onLogout}>Cerrar sesión</button>
          </div>
        </header>

        <main className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Datos para cuenta de cobro">
            <ProfileForm user={user} onChange={updateUser} />
          </Card>

          <Card title="Firma (PNG sin fondo)">
            <SignatureForm user={user} onChange={updateUser} />
          </Card>

          <Card title="Tipos de día">
            <DayTypesManager types={user.dayTypes} onCreate={createDayType} onDelete={deleteDayType} />
          </Card>
        </main>
      </div>
    );
  }

  // Vista principal
  const weekMatrix = buildMonthMatrix(ym.year, ym.month);
  const [addForDate, setAddForDate] = useState(null); // 'YYYY-MM-DD' o null

  return (
    <div className="min-h-screen bg-[#F6F2EA] text-slate-900 p-4 md:p-8">
      <header className="max-w-6xl mx-auto flex items-center justify-between mb-4">
        <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight flex items-center gap-3">
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-black text-white">$</span>
          Mi Nómina
        </h1>
        <div className="flex items-center gap-2 text-sm">
          <span className="opacity-80 hidden sm:inline">{user.profile.fullName || user.email}</span>
          <button className="px-3 py-1 rounded-lg border" onClick={goProfile}>Usuario</button>
          <button className="px-3 py-1 rounded-lg border" onClick={onLogout}>Salir</button>
        </div>
      </header>

      {/* Resumen superior */}
      <section className="max-w-6xl mx-auto mb-6">
        <Card>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center">
            <Stat tag="Ingresos" value={fmtMoney(ingresos)} subtitle={`${monthWorkDays.length} días trabajados`} tone="success" />
            <Stat tag="Gastos" value={fmtMoney(gastos)} subtitle={`${monthExpenses.length} gastos`} tone="danger" />
            <Stat tag="Balance" value={fmtMoney(balance)} subtitle={balance >= 0 ? "Ahorro" : "Déficit"} tone="info" />
            <button className="w-full bg-slate-900 text-white rounded-xl py-3 font-semibold shadow hover:bg-slate-800" onClick={generatePDF}>
              Generar Cuenta de Cobro
            </button>
          </div>
        </Card>
      </section>

      {/* Dos columnas */}
      <main className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Columna izquierda: Calendario + recientes */}
        <section className="space-y-6">
          <Card title="Calendario">
            <div className="flex items-center justify-between mb-3">
              <button
                className="px-3 py-1 rounded-lg border"
                onClick={() =>
                  setYm((s) => {
                    const m = s.month - 1;
                    return m < 0 ? { year: s.year - 1, month: 11 } : { year: s.year, month: m };
                  })
                }
              >
                ◀
              </button>
              <div className="font-semibold">{MONTHS_ES[ym.month]} {ym.year}</div>
              <button
                className="px-3 py-1 rounded-lg border"
                onClick={() =>
                  setYm((s) => {
                    const m = s.month + 1;
                    return m > 11 ? { year: s.year + 1, month: 0 } : { year: s.year, month: m };
                  })
                }
              >
                ▶
              </button>
            </div>

            <div className="grid grid-cols-7 gap-2 text-center text-xs font-medium opacity-70 mb-1">
              {DAYS_SHORT.map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-2">
              {weekMatrix.flat().map((d, idx) => (
                <SquareDayCell
                  key={idx}
                  date={d}
                  month={ym.month}
                  workDays={monthWorkDaysVal}
                  onAdd={(dateStr) => setAddForDate(dateStr)}
                />
              ))}
            </div>

            <div className="mt-3 text-xs opacity-70">
              Tip: toca un día para registrar un trabajo usando tus <b>Tipos de día</b>.
            </div>
          </Card>

          <Card title="Días trabajados recientes">
            <ul className="space-y-2 text-sm">
              {monthWorkDays.length === 0 && (
                <li className="opacity-60">Aún no has registrado días.</li>
              )}
              {monthWorkDays
                .slice()
                .sort((a, b) => (a.date < b.date ? 1 : -1))
                .slice(0, 6)
                .map((d) => {
                  const t = user.dayTypes.find((x) => x.id === d.typeId);
                  return (
                    <li key={d.id} className="flex items-center justify-between rounded-lg border p-2">
                      <span>
                        {new Date(d.date).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" })}
                        {" "}
                        <span className="opacity-60">• {t ? t.name : "(tipo)"}</span>
                      </span>
                      <span className="font-semibold">{fmtMoney(getDayValue(user, d))}</span>
                    </li>
                  );
                })}
            </ul>
          </Card>
        </section>

        {/* Columna derecha: Gastos y Préstamos */}
        <section className="space-y-6">
          <RegisterExpense onSubmit={addExpense} onAddRecurring={addRecurringForMonth} />

          <Card title="Gastos del mes">
            <ul className="space-y-2">
              {monthExpenses.length === 0 && (
                <li className="text-sm opacity-60">Sin gastos aún.</li>
              )}
              {monthExpenses.map((e) => (
                <li key={e.id} className="rounded-xl border p-3 flex items-center justify-between">
                  <div>
                    <div className="font-semibold">{e.concept}</div>
                    <div className="text-xs opacity-60 flex gap-2">
                      <Badge>{e.kind}</Badge>
                      {e.recurring && <Badge variant="outline">Recurrente</Badge>}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold">{fmtMoney(e.amount)}</div>
                    <button
                      className={
                        "mt-1 text-xs px-2 py-1 rounded-lg border " +
                        (e.paid ? "bg-green-100 border-green-300" : "bg-white")
                      }
                      onClick={() => toggleExpensePaid(e.id)}
                    >
                      {e.paid ? "Pagado" : "Marcar pagado"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Préstamos">
            <LoanPanel loans={user.loans} onAdd={addLoan} onToggle={settleLoan} />
          </Card>
        </section>
      </main>

      {/* Modal para agregar día */}
      {addForDate && (
        <AddWorkDayModal
          date={addForDate}
          types={user.dayTypes}
          onClose={() => setAddForDate(null)}
          onCreateType={(t) => createDayType(t)}
          onSubmit={(payload) => {
            addWorkDay(payload);
            setAddForDate(null);
          }}
        />
      )}

      <footer className="max-w-6xl mx-auto mt-10 text-xs opacity-60">
        Local-first • Guarda en tu dispositivo. Exporta PDF desde el botón superior. Para sincronizar entre dispositivos, habilitaremos nube (Supabase) más adelante.
      </footer>
    </div>
  );
}

// ===================== Helpers de negocio =====================
function getDayValue(user, workDay) {
  const t = user.dayTypes.find((x) => x.id === workDay.typeId);
  return t ? t.rate : 0; // aquí podrías sumar recargo por festivo si deseas
}

// ===================== UI genérica =====================
function Card({ title, children }) {
  return (
    <div className="rounded-2xl border border-slate-300/70 bg-white/70 shadow-sm p-4">
      {title && <div className="text-lg font-bold mb-3">{title}</div>}
      {children}
    </div>
  );
}

function Badge({ children, variant }) {
  const base = "inline-block text-[10px] px-2 py-0.5 rounded-full border";
  const styles = variant === "outline" ? "bg-white" : "bg-slate-900 text-white border-slate-900";
  return <span className={`${base} ${styles}`}>{children}</span>;
}

function Stat({ tag, value, subtitle, tone = "info" }) {
  const toneBg = {
    success: "bg-green-100",
    danger: "bg-red-100",
    info: "bg-cyan-100",
  }[tone];
  return (
    <div className={`rounded-xl p-4 ${toneBg}`}>
      <div className="text-sm opacity-70">{tag}</div>
      <div className="text-2xl font-extrabold">{value}</div>
      {subtitle && <div className="text-xs opacity-60">{subtitle}</div>}
    </div>
  );
}

// Calendario cuadrado
function SquareDayCell({ date, month, workDays, onAdd }) {
  if (!date) return <div className="relative w-full pb-[100%] rounded-xl border bg-white/40" />;
  const isOtherMonth = date.getMonth() !== month;
  const key = ymd(date);
  const dayIncome = workDays.filter((d) => d.date === key).reduce((acc, d) => acc + d.__value || 0, 0);
  return (
    <div className={`relative w-full pb-[100%] rounded-xl border bg-white ${isOtherMonth ? "opacity-40" : ""}`}>
      <div className="absolute inset-0 p-2 flex flex-col cursor-pointer" onClick={() => onAdd(key)}>
        <div className="text-xs font-semibold">{date.getDate()}</div>
        {dayIncome > 0 && (
          <div className="mt-auto text-[11px] font-semibold text-right">{fmtMoney(dayIncome)}</div>
        )}
      </div>
    </div>
  );
}

// ===================== Componentes específicos =====================
function RegisterExpense({ onSubmit, onAddRecurring }) {
  const [form, setForm] = useState({ concept: "", amount: "", kind: "Fijo", recurring: false });
  return (
    <Card title="Registrar gastos">
      <div className="space-y-3 text-sm">
        <input
          type="text"
          placeholder="Concepto"
          className="w-full rounded-lg border px-3 py-2"
          value={form.concept}
          onChange={(e) => setForm({ ...form, concept: e.target.value })}
        />
        <input
          type="number"
          placeholder="Valor"
          className="w-full rounded-lg border px-3 py-2"
          value={form.amount}
          onChange={(e) => setForm({ ...form, amount: e.target.value })}
        />
        <select
          className="w-full rounded-lg border px-3 py-2"
          value={form.kind}
          onChange={(e) => setForm({ ...form, kind: e.target.value })}
        >
          <option value="Fijo">Fijo</option>
          <option value="Variable">Variable</option>
        </select>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.recurring}
            onChange={(e) => setForm({ ...form, recurring: e.target.checked })}
          />
          Recurrente
        </label>
        <div className="flex gap-2">
          <button
            className="flex-1 bg-slate-900 text-white rounded-xl py-2.5 font-semibold"
            onClick={() => {
              if (!form.concept || !form.amount) return alert("Completa el concepto y el valor");
              onSubmit(form);
              setForm({ concept: "", amount: "", kind: form.kind, recurring: form.recurring });
            }}
          >
            Registrar gasto
          </button>
          <button className="flex-1 rounded-xl border font-semibold" onClick={onAddRecurring}>
            Generar gastos recurrentes
          </button>
        </div>
      </div>
    </Card>
  );
}

function LoanPanel({ loans, onAdd, onToggle }) {
  const [form, setForm] = useState({ person: "", amount: "" });
  const totalOpen = loans.filter((l) => !l.settled).reduce((acc, l) => acc + l.amount, 0);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex gap-2">
        <input
          type="text"
          placeholder="Persona"
          className="flex-1 rounded-lg border px-3 py-2"
          value={form.person}
          onChange={(e) => setForm({ ...form, person: e.target.value })}
        />
        <input
          type="number"
          placeholder="Monto"
          className="w-32 rounded-lg border px-3 py-2"
          value={form.amount}
          onChange={(e) => setForm({ ...form, amount: e.target.value })}
        />
        <button
          className="rounded-xl bg-slate-900 text-white px-3 font-semibold"
          onClick={() => {
            if (!form.person || !form.amount) return alert("Completa los campos");
            onAdd(form);
            setForm({ person: "", amount: "" });
          }}
        >
          Agregar
        </button>
      </div>

      <div className="text-xs opacity-70">Total abierto: <span className="font-semibold">{fmtMoney(totalOpen)}</span></div>

      <ul className="space-y-2">
        {loans.length === 0 && <li className="opacity-60">No hay préstamos.</li>}
        {loans.map((l) => (
          <li key={l.id} className="rounded-xl border p-2 flex items-center justify-between">
            <div>
              <div className="font-semibold">{l.person}</div>
              <div className="text-xs opacity-60">{new Date(l.date).toLocaleDateString("es-CO")}</div>
            </div>
            <div className="text-right">
              <div className="font-semibold">{fmtMoney(l.amount)}</div>
              <button
                className={
                  "mt-1 text-xs px-2 py-1 rounded-lg border " +
                  (l.settled ? "bg-green-100 border-green-300" : "bg-white")
                }
                onClick={() => onToggle(l.id)}
              >
                {l.settled ? "Saldado" : "Marcar saldado"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ============ Perfil ============
function ProfileForm({ user, onChange }) {
  const [p, setP] = useState(user.profile);
  useEffect(() => setP(user.profile), [user.profile]);

  return (
    <div className="space-y-3 text-sm">
      <label className="block">
        <div className="mb-1">Nombre completo</div>
        <input className="w-full rounded-lg border px-3 py-2" value={p.fullName} onChange={(e) => setP({ ...p, fullName: e.target.value })} />
      </label>
      <label className="block">
        <div className="mb-1">Cédula</div>
        <input className="w-full rounded-lg border px-3 py-2" value={p.cedula} onChange={(e) => setP({ ...p, cedula: e.target.value })} />
      </label>
      <label className="block">
        <div className="mb-1">Plantilla de texto para cuenta de cobro (usa {"{fullName}"}, {"{cedula}"}, {"{monthName}"}, {"{year}"}, {"{totalIngresos}"})</div>
        <textarea className="w-full rounded-lg border px-3 py-2 h-32" value={p.invoiceTemplate} onChange={(e) => setP({ ...p, invoiceTemplate: e.target.value })} />
      </label>
      <div className="flex gap-2">
        <button className="bg-slate-900 text-white rounded-xl px-4 py-2 font-semibold" onClick={() => onChange({ profile: p })}>
          Guardar
        </button>
      </div>
    </div>
  );
}

function SignatureForm({ user, onChange }) {
  const [preview, setPreview] = useState(user.profile.signatureDataUrl || "");

  function onFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = reader.result;
      setPreview(url);
      onChange({ profile: { ...user.profile, signatureDataUrl: url } });
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="space-y-3 text-sm">
      <input type="file" accept="image/*" onChange={onFile} />
      {preview && (
        <div>
          <div className="text-xs opacity-70 mb-1">Vista previa</div>
          <img src={preview} alt="Firma" className="h-20 object-contain bg-white p-2 rounded" />
        </div>
      )}
    </div>
  );
}

function DayTypesManager({ types, onCreate, onDelete }) {
  const [f, setF] = useState({ name: "", place: "", rate: "" });
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-col sm:flex-row gap-2">
        <input className="flex-1 rounded-lg border px-3 py-2" placeholder="Nombre (ej. Turrón Tiempo Completo)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className="flex-1 rounded-lg border px-3 py-2" placeholder="Lugar (ej. Turrón)" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} />
        <input className="w-36 rounded-lg border px-3 py-2" placeholder="Precio" type="number" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />
        <button className="rounded-xl bg-slate-900 text-white px-3 font-semibold" onClick={() => { if (!f.name || !f.rate) return alert("Nombre y precio"); onCreate(f); setF({ name: "", place: "", rate: "" }); }}>
          Agregar
        </button>
      </div>
      <ul className="space-y-2">
        {types.length === 0 && <li className="opacity-60">No hay tipos. Crea al menos uno.</li>}
        {types.map((t) => (
          <li key={t.id} className="rounded-xl border p-2 flex items-center justify-between">
            <div>
              <div className="font-semibold">{t.name}</div>
              <div className="text-xs opacity-60">{t.place || "Sin lugar"}</div>
            </div>
            <div className="flex items-center gap-3">
              <div className="font-semibold">{fmtMoney(t.rate)}</div>
              <button className="text-xs px-2 py-1 rounded-lg border" onClick={() => onDelete(t.id)}>Eliminar</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddWorkDayModal({ date, types, onSubmit, onClose, onCreateType }) {
  const [typeId, setTypeId] = useState(types[0]?.id || "");
  const [isHoliday, setIsHoliday] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newType, setNewType] = useState({ name: "", place: "", rate: "" });

  useEffect(() => setTypeId(types[0]?.id || ""), [types]);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
      <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-lg">
        <div className="text-lg font-bold mb-2">Registrar día – {new Date(date).toLocaleDateString("es-CO")}</div>

        {!showCreate ? (
          <div className="space-y-3 text-sm">
            <label className="block">
              <div className="mb-1">Tipo de día</div>
              <select className="w-full rounded-lg border px-3 py-2" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} — {fmtMoney(t.rate)}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={isHoliday} onChange={(e) => setIsHoliday(e.target.checked)} /> Día festivo
            </label>
            <div className="flex gap-2">
              <button className="flex-1 bg-slate-900 text-white rounded-xl py-2.5 font-semibold" onClick={() => { if (!typeId) return alert("Crea un tipo de día primero"); onSubmit({ date, typeId, isHoliday }); }}>
                Guardar
              </button>
              <button className="flex-1 rounded-xl border font-semibold" onClick={() => setShowCreate(true)}>
                Crear nuevo tipo
              </button>
              <button className="px-3 rounded-xl border" onClick={onClose}>Cerrar</button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="text-sm opacity-70">Nuevo tipo de día</div>
            <input className="w-full rounded-lg border px-3 py-2" placeholder="Nombre" value={newType.name} onChange={(e) => setNewType({ ...newType, name: e.target.value })} />
            <input className="w-full rounded-lg border px-3 py-2" placeholder="Lugar" value={newType.place} onChange={(e) => setNewType({ ...newType, place: e.target.value })} />
            <input className="w-full rounded-lg border px-3 py-2" placeholder="Precio" type="number" value={newType.rate} onChange={(e) => setNewType({ ...newType, rate: e.target.value })} />
            <div className="flex gap-2">
              <button className="flex-1 bg-slate-900 text-white rounded-xl py-2.5 font-semibold" onClick={() => { if (!newType.name || !newType.rate) return alert("Nombre y precio"); onCreateType(newType); setShowCreate(false); }}>
                Guardar tipo
              </button>
              <button className="px-3 rounded-xl border" onClick={() => setShowCreate(false)}>Cancelar</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============ Auth ============
function AuthScreen({ users, onLogin, onRegister }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  function doLogin() {
    const u = users.find((x) => x.email === email && x.password === password);
    if (!u) return setError("Usuario o contraseña incorrectos");
    onLogin(u);
  }
  function doRegister() {
    if (!email || !password) return setError("Completa correo y contraseña");
    if (users.some((x) => x.email === email)) return setError("Ese correo ya está registrado");
    onRegister(email, password);
  }

  return (
    <div className="min-h-screen bg-[#F6F2EA] text-slate-900 p-4 md:p-8 flex items-center justify-center">
      <div className="w-full max-w-md rounded-2xl border bg-white/80 p-6 shadow">
        <h1 className="text-2xl font-extrabold mb-4 text-center">Mi Nómina</h1>
        <div className="flex justify-center gap-2 text-sm mb-4">
          <button className={`px-3 py-1 rounded-lg border ${mode === "login" ? "bg-black text-white" : ""}`} onClick={() => { setMode("login"); setError(""); }}>Iniciar sesión</button>
          <button className={`px-3 py-1 rounded-lg border ${mode === "register" ? "bg-black text-white" : ""}`} onClick={() => { setMode("register"); setError(""); }}>Crear cuenta</button>
        </div>
        <div className="space-y-3 text-sm">
          <input className="w-full rounded-lg border px-3 py-2" placeholder="Correo" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className="w-full rounded-lg border px-3 py-2" placeholder="Contraseña" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {error && <div className="text-red-600 text-xs">{error}</div>}
          {mode === "login" ? (
            <button className="w-full bg-slate-900 text-white rounded-xl py-2.5 font-semibold" onClick={doLogin}>Entrar</button>
          ) : (
            <button className="w-full bg-slate-900 text-white rounded-xl py-2.5 font-semibold" onClick={doRegister}>Registrarme</button>
          )}
        </div>
        <div className="text-[11px] opacity-60 mt-4 text-center">
          * Esta demo guarda los datos por usuario en este dispositivo. Para varios dispositivos, activaremos sincronización en la nube.
        </div>
      </div>
    </div>
  );
}
