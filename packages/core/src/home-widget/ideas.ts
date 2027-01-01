import type { UiLocale } from "@tangow/contracts";
import { homeWidgetHtml } from "./html.js";
import { normalizeHomeWidget } from "./normalize.js";

type Copy = {
  intro: string;
  action: string;
  quotes: [string, string];
  commute: [request: string, leave: string, arrival: string];
  run: [request: string, time: string, window: string];
  budget: [request: string, left: string, pace: string, daily: string];
};

const copy: Record<UiLocale, Copy> = {
  en: {
    intro: "Describe what you want to see and {bot} will draw it.",
    action: "Try",
    quotes: ["“", "”"],
    commute: [
      "A widget that tells me when to leave for work in the morning and for home in the evening.",
      "Leave at",
      "At work by 08:47",
    ],
    run: [
      "A widget that finds the best time for a run around the rain and my meetings.",
      "Run at 12:30",
      "45 dry minutes between meetings",
    ],
    budget: [
      "A widget that shows how much I have left this month and if I’m spending too fast.",
      "You have left",
      "Slow down a little",
      "{daily} a day until the 31st",
    ],
  },
  fr: {
    intro: "Décrivez ce que vous voulez voir, {bot} le dessine.",
    action: "Essayer",
    quotes: ["« ", " »"],
    commute: [
      "Un widget qui me dit quand partir : le matin vers le boulot, le soir vers la maison.",
      "Pars à",
      "Au bureau à 08:47",
    ],
    run: [
      "Un widget qui trouve le meilleur moment pour courir, entre la pluie et mes réunions.",
      "Cours à 12:30",
      "45 min au sec, entre deux réunions",
    ],
    budget: [
      "Un widget qui montre ce qu'il me reste ce mois-ci, et si je dépense trop vite.",
      "Il te reste",
      "Ralentis un peu",
      "{daily} par jour d'ici le 31",
    ],
  },
  ru: {
    intro: "Опишите, что хотите увидеть, и {bot} это нарисует.",
    action: "Попробовать",
    quotes: ["«", "»"],
    commute: [
      "Виджет, который подскажет, когда выходить утром на работу, а вечером домой.",
      "Выходи в",
      "В офисе в 08:47",
    ],
    run: [
      "Виджет, который найдёт время для пробежки с учётом дождя и моих встреч.",
      "Беги в 12:30",
      "45 минут без дождя между встречами",
    ],
    budget: [
      "Виджет, который покажет, сколько осталось на этот месяц и не слишком ли быстро я трачу деньги.",
      "Осталось",
      "Трать чуть меньше",
      "{daily} в день до 31-го",
    ],
  },
  "zh-CN": {
    intro: "描述你想看到的内容，{bot} 会帮你画出来。",
    action: "试一试",
    quotes: ["“", "”"],
    commute: [
      "一个能提醒我早上几点出门上班、晚上几点动身回家的小组件。",
      "出发时间",
      "08:47 到办公室",
    ],
    run: [
      "一个能避开下雨和会议，帮我找到最佳跑步时间的小组件。",
      "12:30 去跑步",
      "两场会议之间有 45 分钟不会下雨",
    ],
    budget: [
      "一个能显示我这个月还剩多少钱、花钱是否太快的小组件。",
      "剩余金额",
      "花钱慢一点",
      "到 31 日每天可花 {daily}",
    ],
  },
  de: {
    intro: "Beschreibe, was du sehen möchtest, und {bot} zeichnet es.",
    action: "Ausprobieren",
    quotes: ["„", "“"],
    commute: [
      "Ein Widget, das mir sagt, wann ich los muss, morgens zur Arbeit und abends nach Hause.",
      "Los um",
      "Um 08:47 im Büro",
    ],
    run: [
      "Ein Widget, das zwischen Regen und Terminen die beste Zeit zum Laufen findet.",
      "Lauf um 12:30",
      "45 Min. trocken zwischen zwei Terminen",
    ],
    budget: [
      "Ein Widget, das zeigt, wie viel mir diesen Monat bleibt und ob ich zu schnell Geld ausgebe.",
      "Noch übrig",
      "Etwas langsamer",
      "{daily} pro Tag bis zum 31.",
    ],
  },
  es: {
    intro: "Describe lo que quieres ver y {bot} lo dibujará.",
    action: "Probar",
    quotes: ["«", "»"],
    commute: [
      "Un widget que me diga cuándo salir por la mañana al trabajo y por la tarde a casa.",
      "Sal a las",
      "En la oficina a las 08:47",
    ],
    run: [
      "Un widget que encuentre el mejor momento para correr entre la lluvia y mis reuniones.",
      "Corre a las 12:30",
      "45 min sin lluvia entre reuniones",
    ],
    budget: [
      "Un widget que me diga cuánto me queda este mes y si gasto demasiado rápido.",
      "Te quedan",
      "Gasta un poco menos",
      "{daily} al día hasta el 31",
    ],
  },
  "pt-BR": {
    intro: "Descreva o que quer ver e {bot} vai desenhar.",
    action: "Experimentar",
    quotes: ["“", "”"],
    commute: [
      "Um widget que me avise quando sair de manhã para o trabalho e à noite para casa.",
      "Saia às",
      "No escritório às 08:47",
    ],
    run: [
      "Um widget que encontre a melhor hora para correr entre a chuva e minhas reuniões.",
      "Corra às 12:30",
      "45 min sem chuva entre reuniões",
    ],
    budget: [
      "Um widget que mostre quanto me resta este mês e se estou gastando rápido demais.",
      "Ainda restam",
      "Vá mais devagar",
      "{daily} por dia até dia 31",
    ],
  },
  ko: {
    intro: "보고 싶은 내용을 설명하면 {bot} 봇이 그려 드려요.",
    action: "사용해 보기",
    quotes: ["“", "”"],
    commute: [
      "아침에 출근할 때와 저녁에 퇴근할 때 언제 출발해야 하는지 알려 주는 위젯.",
      "출발 시간",
      "08:47 사무실 도착",
    ],
    run: [
      "비와 회의를 피해 달리기 좋은 시간을 찾아 주는 위젯.",
      "12:30에 달리기",
      "회의 사이 비가 오지 않는 45분",
    ],
    budget: [
      "이번 달 남은 돈과 너무 빨리 쓰고 있는지 알려 주는 위젯.",
      "남은 금액",
      "조금만 아껴 보세요",
      "31일까지 하루 {daily}",
    ],
  },
  tr: {
    intro: "Ne görmek istediğini anlat, {bot} çizsin.",
    action: "Dene",
    quotes: ["“", "”"],
    commute: [
      "Sabah işe, akşam eve ne zaman çıkmam gerektiğini söyleyen bir araç takımı.",
      "Çıkış saati",
      "08:47’de ofistesin",
    ],
    run: [
      "Yağmuru ve toplantılarımı hesaba katarak en iyi koşu saatini bulan bir araç takımı.",
      "12:30’da koş",
      "Toplantı arası 45 dakika yağış yok",
    ],
    budget: [
      "Bu ay ne kadar param kaldığını ve çok hızlı harcayıp harcamadığımı gösteren bir araç takımı.",
      "Kalan",
      "Biraz yavaşla",
      "31’ine kadar günde {daily}",
    ],
  },
  hi: {
    intro: "बताएँ कि आप क्या देखना चाहते हैं और {bot} उसे बना देगा।",
    action: "आज़माएँ",
    quotes: ["“", "”"],
    commute: [
      "एक विजेट जो बताए कि सुबह काम पर और शाम को घर जाने के लिए कब निकलना है।",
      "निकलने का समय",
      "08:47 पर दफ़्तर पहुँचेंगे",
    ],
    run: [
      "एक विजेट जो बारिश और मेरी मीटिंग के बीच दौड़ने का सबसे अच्छा समय ढूँढे।",
      "12:30 पर दौड़ें",
      "मीटिंग के बीच 45 मिनट बारिश नहीं होगी",
    ],
    budget: [
      "एक विजेट जो बताए कि इस महीने कितने पैसे बचे हैं और क्या मैं बहुत तेज़ी से खर्च कर रहा हूँ।",
      "बाकी रकम",
      "थोड़ा कम खर्च करें",
      "31 तक रोज़ {daily}",
    ],
  },
};

const t = (value: string, size = 15, o = {}) => ({ type: "text", value, size, ...o });
const col = (children: unknown[], o = {}) => ({ type: "vstack", align: "leading", children, ...o });
const row = (children: unknown[], o = {}) => ({ type: "hstack", children, ...o });
const z = (children: unknown[]) => ({
  type: "zstack",
  align: "topLeading",
  width: "fill",
  height: "fill",
  children,
});
const path = (d: string, w: number, h: number, o = {}) => ({
  type: "path",
  d,
  viewBox: [w, h],
  width: w,
  height: h,
  ...o,
});
const sp = { type: "spacer" };
const pad = { width: "fill", height: "fill", padding: 16, frameAlign: "topLeading" };

export function homeWidgetIdeas(locale: UiLocale, bot: string) {
  const words = copy[locale];
  // 1. Commute: hills, a road and two ends.
  const commute = {
    background: { linear: ["#FF9A62", "#F9C27B", "#FBE3B3"] },
    tree: z([
      { type: "circle", width: 58, height: 58, fill: "#FFF3CF", offset: [236, 34], opacity: 0.9 },
      path("M0 60 C50 20 90 34 140 52 C200 74 250 10 338 34 L338 110 L0 110 Z", 338, 110, {
        fill: "#E0784B",
        offset: [0, 48],
      }),
      path("M0 50 C70 30 130 62 190 46 C250 30 290 40 338 26 L338 80 L0 80 Z", 338, 80, {
        fill: "#A8452F",
        offset: [0, 78],
      }),
      path("M34 32 C80 6 120 40 170 22 C220 4 262 34 304 12", 338, 44, {
        stroke: "#FFFFFF",
        strokeWidth: 3,
        dash: [1, 8],
        offset: [0, 104],
      }),
      { type: "circle", width: 26, height: 26, fill: "#FFFFFF", offset: [16, 122] },
      { type: "icon", name: "house", size: 14, color: "#5A2418", offset: [22, 128] },
      { type: "circle", width: 26, height: 26, fill: "#FFFFFF", offset: [294, 100] },
      { type: "icon", name: "briefcase", size: 14, color: "#5A2418", offset: [300, 106] },
      col(
        [
          t(words.commute[1], 15, { weight: "semibold", color: "#5A2418" }),
          t("08:12", 44, { weight: "bold", design: "rounded", color: "#3B130B" }),
          t(words.commute[2], 13, { weight: "medium", color: "#5A2418" }),
        ],
        pad,
      ),
    ]),
  };
  // 2. Run: the day as rain bars, meetings as blocks, the free dry slot lit.
  const rain = [10, 16, 26, 34, 30, 20, 9, 3, 0, 0, 4, 12, 24, 36, 38, 30, 18, 10],
    X = (i: number) => 16 + i * 17;
  const run = {
    background: { linear: ["#0B3B4C", "#0F5C63"], from: [0, 0], to: [1, 1] },
    tree: z([
      ...rain.map((h, i) => ({
        type: "capsule",
        width: 9,
        height: Math.max(h, 3),
        fill: "#6FC3D6",
        opacity: h ? 0.75 : 0.35,
        offset: [X(i) + 4, 134 - Math.max(h, 3)],
      })),
      { type: "rect", width: 46, height: 44, radius: 10, fill: "#D6F26B", offset: [X(7) - 1, 92] },
      { type: "icon", name: "footprints", size: 22, color: "#0B3B4C", offset: [X(7) + 11, 103] },
      ...(
        [
          [2, 2],
          [5, 2],
          [11, 3],
        ] as const
      ).map(([i, n]) => ({
        type: "rect",
        width: n * 17 - 4,
        height: 5,
        radius: 2.5,
        fill: "#FFFFFF",
        offset: [X(i) + 2, 84],
      })),
      ...(
        [
          [8, 0],
          [12, 6],
          [16, 12],
        ] as const
      ).map(([v, i]) =>
        t(locale === "fr" ? `${v} h` : `${v}:00`, 11, {
          color: "#A9D6DB",
          offset: [X(i) + 2, 139],
        }),
      ),
      col(
        [
          row(
            [
              t(words.run[1], 28, { weight: "bold", design: "rounded", color: "#FFFFFF" }),
              sp,
              { type: "icon", name: "cloud-rain", size: 22, color: "#6FC3D6" },
            ],
            { width: "fill" },
          ),
          t(words.run[2], 14, { color: "#CDE9EA" }),
        ],
        { ...pad, spacing: 2 },
      ),
    ]),
  };
  // 3. Budget: the month's spending against the steady pace.
  const euro = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  });
  const amount = (value: number) => euro.format(value).replaceAll("\u00a0", " ");
  const budget = {
    background: "#F4EFE6",
    tree: z([
      path("M0 112 C30 104 44 98 66 84 C88 70 92 52 118 44 L118 130 L0 130 Z", 194, 130, {
        fill: { linear: ["#E4572E66", "#E4572E00"] },
        offset: [184, 22],
        width: 154,
      }),
      path("M0 112 L194 6", 194, 130, {
        stroke: "#1F2A2466",
        strokeWidth: 2,
        dash: [3, 5],
        offset: [184, 22],
        width: 154,
      }),
      path("M0 112 C30 104 44 98 66 84 C88 70 92 52 118 38", 194, 130, {
        stroke: "#E4572E",
        strokeWidth: 4,
        offset: [184, 22],
        width: 154,
      }),
      {
        type: "circle",
        width: 14,
        height: 14,
        fill: "#E4572E",
        stroke: "#F4EFE6",
        strokeWidth: 3,
        offset: [271, 53],
      },
      t(`+${amount(90)}`, 15, { weight: "bold", color: "#B93A16", offset: [228, 32] }),
      col(
        [
          t(words.budget[1], 14, { weight: "medium", color: "#5C665F" }),
          t(amount(612), 40, { weight: "bold", design: "rounded", color: "#1F2A24" }),
          sp,
          t(words.budget[2], 14, { weight: "semibold", color: "#B93A16" }),
          t(words.budget[3].replace("{daily}", amount(38)), 13, { color: "#5C665F" }),
        ],
        { ...pad, spacing: 2 },
      ),
    ]),
  };
  // Fixed example day, independent of the person's clock or data.
  const cards = (
    [
      ["commute", commute],
      ["run", run],
      ["budget", budget],
    ] as const
  ).map(([id, layout]) => {
    const request = words[id][0];
    const sample = normalizeHomeWidget(
      { summary: request, layout, expires_at: "2026-12-30T22:00:00Z" },
      new Date("2026-12-30T07:00:00Z"),
    );
    if ("errors" in sample) throw new Error(sample.errors.join());
    return {
      id,
      request,
      quote: words.quotes[0] + request + words.quotes[1],
      html: homeWidgetHtml(sample.frames[0]!),
    };
  });
  return { intro: words.intro.replace("{bot}", () => bot), action: words.action, cards };
}
