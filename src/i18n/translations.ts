import type { Language } from '../quant/types';

export interface Translations {
  brand: string;
  navTerminal: string;
  navRadar: string;
  navBacktest: string;
  navJournal: string;
  langSwitch: string;

  goldLabel: string;
  btcLabel: string;
  liveFeed: string;
  offlineSnapshot: string;
  basisCalibrated: string;
  refresh: string;
  loadingMarket: string;

  zonesOverlay: string;
  oteOverlay: string;
  signalsOverlay: string;
  emaOverlay: string;
  sessionsOverlay: string;
  cvdOverlay: string;
  wsLive: string;
  pollingLive: string;

  regimeBullish: string;
  regimeRanging: string;
  regimeBearish: string;
  rangePos: string;
  premiumZone: string;
  discountZone: string;
  equilibriumZone: string;
  dataSource: string;

  inspectorTitle: string;
  noSignalYet: string;
  topShort: string;
  bottomLong: string;
  entry: string;
  stopLoss: string;
  tp1: string;
  tp2: string;
  tp3: string;
  riskReward: string;
  bayesianProb: string;
  priorBase: string;
  confluences: string;
  factorBreakdown: string;
  saveToJournal: string;
  savedToast: string;

  positionCalc: string;
  accountBalance: string;
  riskPct: string;
  riskUsd: string;
  positionUnits: string;
  goldLots: string;
  stopDistance: string;

  markovTitle: string;
  markovSub: string;
  reversalOdds: string;
  fromTo: string;

  signalLogTitle: string;
  signalLogEmpty: string;
  colTime: string;
  colDirection: string;
  colPattern: string;
  colGrade: string;
  colEntry: string;
  colSL: string;
  colTP2: string;
  colPosterior: string;
  colRR: string;
  colZone: string;
  mtfTitle: string;
  analogTitle: string;
  optimizeBtn: string;
  optimizingBtn: string;
  optimizerTitle: string;
  optimizerSub: string;
  applyWinner: string;

  radarTitle: string;
  radarSubtitle: string;
  scanNow: string;
  scanning: string;
  soundAlerts: string;
  statusActiveLock: string;
  statusApproaching: string;
  statusWatch: string;
  distanceAtr: string;
  openChart: string;
  radarEmpty: string;

  backtestTitle: string;
  backtestSubtitle: string;
  runBacktest: string;
  saveReport: string;
  exportCsv: string;
  pivotLeft: string;
  pivotRight: string;
  minPosterior: string;
  atrStopBuffer: string;
  spreadCost: string;
  commissionPct: string;
  targetTp: string;
  precisionLabel: string;
  precisionOn: string;
  precisionOff: string;
  breakevenLabel: string;
  breakevenOn: string;
  breakevenOff: string;
  partialTpLabel: string;
  partialTpOn: string;
  partialTpOff: string;
  adxLabel: string;
  adxExhaustion: string;
  closeStrengthLabel: string;

  metricProfitFactor: string;
  metricSharpe: string;
  metricMaxDd: string;
  metricWinRate: string;
  metricExpectancy: string;
  metricTotalTrades: string;
  metricNetReturn: string;
  metricAvgR: string;

  inSampleLabel: string;
  outOfSampleLabel: string;
  lookbackBars: string;
  monteCarloTitle: string;
  monteCarloSub: string;
  mcMedian: string;
  mcP5: string;
  mcP95: string;
  mcDd95: string;
  mcRuin20: string;
  overfitNote: string;
  overfitOk: string;
  equityCurveTitle: string;
  patternStatsTitle: string;
  tradesTableTitle: string;
  savedReportsTitle: string;
  noReportsYet: string;
  deleteBtn: string;
  disclaimerNote: string;

  journalTitle: string;
  journalSubtitle: string;
  addManualTrade: string;
  exportJson: string;
  importJson: string;
  filterAll: string;
  filterPlanned: string;
  filterOpen: string;
  filterWin: string;
  filterLoss: string;
  searchPlaceholder: string;
  journalEmpty: string;
  journalNotes: string;
  statusLabel: string;
  realizedR: string;
  realizedPnl: string;
  closeTrade: string;
  saveEntry: string;
  cancel: string;
  totalRealizedR: string;
  journalWinRate: string;
  journalProfitFactor: string;
  loggedCount: string;
}

export const TRANSLATIONS: Record<Language, Translations> = {
  ar: {
    brand: 'ALI GOLD QUANT',
    navTerminal: 'الشارت',
    navRadar: 'الرادار',
    navBacktest: 'الباكتيست',
    navJournal: 'السجل',
    langSwitch: 'EN',

    goldLabel: 'الذهب XAUUSD',
    btcLabel: 'بيتكوين BTCUSD',
    liveFeed: 'بيانات حية',
    offlineSnapshot: 'بيانات مرجعية غير متصلة',
    basisCalibrated: 'معاير مع السبوت',
    refresh: 'تحديث',
    loadingMarket: 'جارٍ تحميل بيانات السوق والتحليل الكمي...',

    zonesOverlay: 'المناطق',
    oteOverlay: 'نطاق OTE',
    signalsOverlay: 'الإشارات',
    emaOverlay: 'المتوسطات',
    sessionsOverlay: 'الجلسات',
    cvdOverlay: 'الدلتا',
    wsLive: 'بث لحظي WS',
    pollingLive: 'تحديث دوري',

    regimeBullish: 'صاعد',
    regimeRanging: 'عرضي',
    regimeBearish: 'هابط',
    rangePos: 'الموقع في النطاق',
    premiumZone: 'علاوة (بيع)',
    discountZone: 'خصم (شراء)',
    equilibriumZone: 'توازن',
    dataSource: 'المصدر',

    inspectorTitle: 'تفاصيل صفقة القمة / القاع',
    noSignalYet: 'لا توجد إشارة مؤكدة بالحد الأدنى المطلوب حالياً. جرّب تخفيف عتبة بايز أو تغيير الفريم.',
    topShort: 'قمة — بيع',
    bottomLong: 'قاع — شراء',
    entry: 'الدخول',
    stopLoss: 'وقف الخسارة',
    tp1: 'الهدف 1',
    tp2: 'الهدف 2',
    tp3: 'الهدف 3',
    riskReward: 'العائد للمخاطرة',
    bayesianProb: 'تقدير بايز التكيفي',
    priorBase: 'الأساس المسبق',
    confluences: 'التوافقات',
    factorBreakdown: 'تفكيك عوامل التقييم',
    saveToJournal: 'حفظ في السجل',
    savedToast: 'تم حفظ الصفقة في السجل الشخصي',

    positionCalc: 'حاسبة حجم الصفقة والمخاطرة',
    accountBalance: 'رأس المال ($)',
    riskPct: 'المخاطرة (%)',
    riskUsd: 'قيمة المخاطرة',
    positionUnits: 'الوحدات / الحجم',
    goldLots: 'لوت تقريبي',
    stopDistance: 'مسافة الوقف',

    markovTitle: 'مصفوفة انتقال ماركوف (3 حالات)',
    markovSub: 'احتمالات الانتقال التجريبية المحسوبة من الشموع السابقة فقط دون نظرة مسبقة.',
    reversalOdds: 'احتمال تغير النظام',
    fromTo: 'من \\ إلى',

    signalLogTitle: 'سجل إشارات القمم والقيعان المرصودة',
    signalLogEmpty: 'لم ترصد إشارات مطابقة للفلاتر الحالية.',
    colTime: 'الوقت',
    colDirection: 'الاتجاه',
    colPattern: 'النمط',
    colGrade: 'الدرجة',
    colEntry: 'الدخول',
    colSL: 'الوقف',
    colTP2: 'الهدف 2',
    colPosterior: 'بايز %',
    colRR: 'R:R',
    colZone: 'النطاق',
    mtfTitle: 'توافق الفريمات الأعلى (MTF)',
    analogTitle: 'سوابق تاريخية مطابقة (k-NN)',
    optimizeBtn: 'تحسين تلقائي (IS)',
    optimizingBtn: 'جارٍ التحسين...',
    optimizerTitle: 'مُحسّن المعلمات داخل العينة (Walk-Forward)',
    optimizerSub: 'يبحث في 36 توليفة داخل العينة الأولى (60%) فقط ثم يعرض الأداء الفعلي على العينة المستقبلية (40%) لكشف أي تخصيص زائد.',
    applyWinner: 'تطبيق',

    radarTitle: 'رادار فرص الانعكاس اللحظي',
    radarSubtitle: 'يمسح الذهب والبيتكوين عبر الفريمات (15m · 1h · 4h) لتحديد القرب من القمم والقيعان وربط كل فرصة بالشارت.',
    scanNow: 'مسح الآن',
    scanning: 'جارٍ المسح...',
    soundAlerts: 'تنبيه صوتي',
    statusActiveLock: 'إشارة مفعّلة',
    statusApproaching: 'قريب من المنطقة',
    statusWatch: 'مراقبة',
    distanceAtr: 'البعد (ATR)',
    openChart: 'فتح على الشارت',
    radarEmpty: 'اضغط على "مسح الآن" لتحديث فرص القمم والقيعان.',

    backtestTitle: 'اختبار Walk-Forward بلا نظرة مسبقة',
    backtestSubtitle: 'يعيد المحرك تنفيذ كل شمعة بالتسلسل الزمني مع خصم السبريد والعمولات وتحديث أوزان بايز بعد إغلاق الصفقة فقط.',
    runBacktest: 'تشغيل الاختبار',
    saveReport: 'حفظ التقرير',
    exportCsv: 'تصدير CSV',
    pivotLeft: 'شموع القمة/القاع (يسار)',
    pivotRight: 'شموع التأكيد (يمين)',
    minPosterior: 'أقل احتمال بايز (%)',
    atrStopBuffer: 'هامش الوقف (ATR)',
    spreadCost: 'السبريد / الانزلاق (سعر)',
    commissionPct: 'العمولة الذهاب/إياب (%)',
    targetTp: 'هدف الإغلاق',
    precisionLabel: 'فلتر الجودة العالية',
    precisionOn: 'دقة عالية (ADX + إغلاق)',
    precisionOff: 'جميع الإعدادات',
    breakevenLabel: 'تأمين نقطة الدخول',
    breakevenOn: 'تأمين تلقائي (+1.6R)',
    breakevenOff: 'وقف ثابت',
    partialTpLabel: 'جني ربح جزئي',
    partialTpOn: '50% عند TP1 + نقل الوقف',
    partialTpOff: 'هدف كامل واحد',
    adxLabel: 'ADX',
    adxExhaustion: 'ضعف زخم',
    closeStrengthLabel: 'قوة الإغلاق',

    metricProfitFactor: 'معامل الربحية',
    metricSharpe: 'نسبة شارب',
    metricMaxDd: 'أقصى تراجع',
    metricWinRate: 'نسبة النجاح',
    metricExpectancy: 'التوقع الرياضي',
    metricTotalTrades: 'عدد الصفقات',
    metricNetReturn: 'صافي العائد',
    metricAvgR: 'متوسط R',

    inSampleLabel: 'داخل العينة (60%)',
    outOfSampleLabel: 'خارج العينة (40%)',
    lookbackBars: 'عدد الشموع',
    monteCarloTitle: 'محاكاة مونت كارلو (400 مسار)',
    monteCarloSub: 'إعادة ترتيب عشوائية للصفقات التاريخية لتقدير أسوأ تراجع محتمل ونطاق الرصيد الواقعي.',
    mcMedian: 'الوسيط (P50)',
    mcP5: 'أسوأ 5% (P5)',
    mcP95: 'أفضل 5% (P95)',
    mcDd95: 'تراجع P95',
    mcRuin20: 'احتمال تراجع ≥20%',
    overfitNote: 'تحذير: فجوة كبيرة بين داخل وخارج العينة — راجع احتمالية التخصيص الزائد (Overfitting).',
    overfitOk: 'استقرار مقبول بين العينة الأولى والعينة المستقبلية.',
    equityCurveTitle: 'منحنى الرصيد والتراجع',
    patternStatsTitle: 'أداء الأنماط التفصيلي',
    tradesTableTitle: 'سجل الصفقات التاريخية',
    savedReportsTitle: 'التقارير المحفوظة',
    noReportsYet: 'لا توجد تقارير محفوظة بعد.',
    deleteBtn: 'حذف',
    disclaimerNote: 'أداة تحليلية للاستعمال الشخصي فقط وليست نصيحة مالية. النتائج التاريخية لا تضمن الأداء المستقبلي.',

    journalTitle: 'سجل الصفقات الشخصي',
    journalSubtitle: 'توثيق صفقاتك المخططة والمنفذة محلياً على جهازك مع إمكانية التصدير والاستيراد كنسخة احتياطية.',
    addManualTrade: 'إضافة صفقة',
    exportJson: 'تصدير JSON',
    importJson: 'استيراد JSON',
    filterAll: 'الكل',
    filterPlanned: 'مخطط',
    filterOpen: 'مفتوح',
    filterWin: 'ربح',
    filterLoss: 'خسارة',
    searchPlaceholder: 'بحث بالأصل أو النمط أو الملاحظة...',
    journalEmpty: 'السجل فارغ. احفظ إشارة من الشارت أو أضف صفقة يدوياً.',
    journalNotes: 'ملاحظات',
    statusLabel: 'الحالة',
    realizedR: 'النتيجة (R)',
    realizedPnl: 'الربح/الخسارة ($)',
    closeTrade: 'إغلاق / تحديث',
    saveEntry: 'حفظ',
    cancel: 'إلغاء',
    totalRealizedR: 'إجمالي R المحقق',
    journalWinRate: 'نسبة نجاح السجل',
    journalProfitFactor: 'معامل ربح السجل',
    loggedCount: 'الصفقات المسجلة',
  },
  en: {
    brand: 'ALI GOLD QUANT',
    navTerminal: 'Terminal',
    navRadar: 'Scanner',
    navBacktest: 'Backtest',
    navJournal: 'Journal',
    langSwitch: 'عربي',

    goldLabel: 'Gold XAUUSD',
    btcLabel: 'Bitcoin BTCUSD',
    liveFeed: 'Live Feed',
    offlineSnapshot: 'Offline Snapshot',
    basisCalibrated: 'Spot Calibrated',
    refresh: 'Refresh',
    loadingMarket: 'Loading market candles and running quantitative engine...',

    zonesOverlay: 'Zones',
    oteOverlay: 'OTE Range',
    signalsOverlay: 'Signals',
    emaOverlay: 'EMAs',
    sessionsOverlay: 'Sessions',
    cvdOverlay: 'Delta',
    wsLive: 'Live WS',
    pollingLive: 'Live Poll',

    regimeBullish: 'Bullish',
    regimeRanging: 'Ranging',
    regimeBearish: 'Bearish',
    rangePos: 'Range Position',
    premiumZone: 'Premium (Short)',
    discountZone: 'Discount (Long)',
    equilibriumZone: 'Equilibrium',
    dataSource: 'Source',

    inspectorTitle: 'Top / Bottom Setup Inspector',
    noSignalYet: 'No confirmed signal meets the current posterior threshold. Try lowering the threshold or switching timeframe.',
    topShort: 'Top — Short',
    bottomLong: 'Bottom — Long',
    entry: 'Entry',
    stopLoss: 'Stop Loss',
    tp1: 'Target 1',
    tp2: 'Target 2',
    tp3: 'Target 3',
    riskReward: 'Risk / Reward',
    bayesianProb: 'Adaptive Bayesian Estimate',
    priorBase: 'Prior Base',
    confluences: 'Confluences',
    factorBreakdown: 'Evidence Factor Breakdown',
    saveToJournal: 'Save to Journal',
    savedToast: 'Setup saved to personal journal',

    positionCalc: 'Position Size & Risk Calculator',
    accountBalance: 'Account ($)',
    riskPct: 'Risk (%)',
    riskUsd: 'Risk Amount',
    positionUnits: 'Units / Size',
    goldLots: 'Approx. Lots',
    stopDistance: 'Stop Distance',

    markovTitle: 'Markov Regime Matrix (3-State)',
    markovSub: 'Empirical transition odds computed causally from prior bars only.',
    reversalOdds: 'Regime Flip Odds',
    fromTo: 'From \\ To',

    signalLogTitle: 'Detected Top & Bottom Signals',
    signalLogEmpty: 'No signals matched the active parameters.',
    colTime: 'Time',
    colDirection: 'Direction',
    colPattern: 'Pattern',
    colGrade: 'Grade',
    colEntry: 'Entry',
    colSL: 'Stop',
    colTP2: 'TP2',
    colPosterior: 'Bayes %',
    colRR: 'R:R',
    colZone: 'Zone',
    mtfTitle: 'Higher-Timeframe Context (MTF)',
    analogTitle: 'Historical Analogs (k-NN)',
    optimizeBtn: 'Auto-Optimize (IS)',
    optimizingBtn: 'Optimizing...',
    optimizerTitle: 'In-Sample Parameter Optimizer (Walk-Forward)',
    optimizerSub: 'Grid-searches 36 setups strictly on In-Sample (60%) and displays unseen Out-of-Sample (40%) results to expose overfitting.',
    applyWinner: 'Apply',

    radarTitle: 'Real-Time Reversal Scanner',
    radarSubtitle: 'Scans Gold & Bitcoin across 15m · 1h · 4h to map proximity to major tops & bottoms and jump straight to the chart.',
    scanNow: 'Scan Now',
    scanning: 'Scanning...',
    soundAlerts: 'Audio Alert',
    statusActiveLock: 'Active Signal',
    statusApproaching: 'Near Zone',
    statusWatch: 'Watching',
    distanceAtr: 'Dist (ATR)',
    openChart: 'Open Chart',
    radarEmpty: 'Click Scan Now to refresh top & bottom opportunities.',

    backtestTitle: 'Zero Look-Ahead Walk-Forward Backtest',
    backtestSubtitle: 'Replays history bar-by-bar deducting spread & fees, updating Bayesian weights strictly after trades close.',
    runBacktest: 'Run Backtest',
    saveReport: 'Save Report',
    exportCsv: 'Export CSV',
    pivotLeft: 'Pivot Left Bars',
    pivotRight: 'Confirm Right Bars',
    minPosterior: 'Min Bayes Threshold (%)',
    atrStopBuffer: 'SL Buffer (ATR)',
    spreadCost: 'Spread / Slippage',
    commissionPct: 'Commission RT (%)',
    targetTp: 'Exit Target',
    precisionLabel: 'Precision Filter',
    precisionOn: 'High-Precision (ADX + Close)',
    precisionOff: 'All Setups',
    breakevenLabel: 'Auto Breakeven',
    breakevenOn: 'Active (+1.6R → BE)',
    breakevenOff: 'Fixed SL/TP',
    partialTpLabel: 'Partial Scale-Out',
    partialTpOn: '50% @ TP1 + SL→BE',
    partialTpOff: 'Single Full Target',
    adxLabel: 'ADX',
    adxExhaustion: 'Rolling',
    closeStrengthLabel: 'Close',

    metricProfitFactor: 'Profit Factor',
    metricSharpe: 'Sharpe Ratio',
    metricMaxDd: 'Max Drawdown',
    metricWinRate: 'Win Rate',
    metricExpectancy: 'Expectancy',
    metricTotalTrades: 'Total Trades',
    metricNetReturn: 'Net Return',
    metricAvgR: 'Avg R',

    inSampleLabel: 'In-Sample (60%)',
    outOfSampleLabel: 'Out-of-Sample (40%)',
    lookbackBars: 'Lookback Bars',
    monteCarloTitle: 'Monte Carlo Simulation (400 Runs)',
    monteCarloSub: 'Bootstrap-resampled trade sequences to stress-test realistic drawdown tails and equity bands.',
    mcMedian: 'Median (P50)',
    mcP5: 'Worst 5% (P5)',
    mcP95: 'Best 5% (P95)',
    mcDd95: 'P95 Max DD',
    mcRuin20: 'DD ≥20% Odds',
    overfitNote: 'Caution: Notable gap between in-sample and out-of-sample results — watch for overfitting.',
    overfitOk: 'Consistent behavior between in-sample and forward out-of-sample split.',
    equityCurveTitle: 'Equity Curve & Drawdown',
    patternStatsTitle: 'Per-Pattern Breakdown',
    tradesTableTitle: 'Simulated Trade Ledger',
    savedReportsTitle: 'Saved Backtest Reports',
    noReportsYet: 'No saved reports yet.',
    deleteBtn: 'Delete',
    disclaimerNote: 'Personal-use analytical tool only — not financial advice. Past results do not guarantee future performance.',

    journalTitle: 'Personal Trade Journal',
    journalSubtitle: 'Record planned and executed reversal setups locally with JSON backup export and import.',
    addManualTrade: 'Add Trade',
    exportJson: 'Export JSON',
    importJson: 'Import JSON',
    filterAll: 'All',
    filterPlanned: 'Planned',
    filterOpen: 'Open',
    filterWin: 'Win',
    filterLoss: 'Loss',
    searchPlaceholder: 'Search symbol, pattern, or note...',
    journalEmpty: 'Journal is empty. Save a signal from the terminal or log a trade manually.',
    journalNotes: 'Notes',
    statusLabel: 'Status',
    realizedR: 'Realized (R)',
    realizedPnl: 'Realized PnL ($)',
    closeTrade: 'Update',
    saveEntry: 'Save',
    cancel: 'Cancel',
    totalRealizedR: 'Total Realized R',
    journalWinRate: 'Journal Win Rate',
    journalProfitFactor: 'Profit Factor',
    loggedCount: 'Logged Trades',
  },
};
