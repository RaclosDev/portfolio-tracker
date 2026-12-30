import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../lib/importTable.ts';
import { applyInstrumentChange, detectImportColumns, importOptionsSchema, sameOperations, type Cell, type DayFx, type ImportInstrument, type ImportOptions } from './import.ts';
import { detectImportFormat, formatBroker, formatColumns, formatInstruments, IMPORT_FORMATS, previewFormat, readImportFormat } from './importFormats.ts';
import { instrumentInputSchema, type Instrument, type OperationData } from './schemas.ts';

/** Cambios por 1 € para todos los días: con ellos están hechas a mano las cuentas de abajo. */
const RATES: Record<string, number> = { USD: 1.0885, GBP: 0.84, CHF: 0.95, SEK: 11 };
const dayFx: DayFx = (currency) => RATES[currency];
interface Read { existing?: Instrument[]; options?: Partial<ImportOptions>; accepted?: ReadonlySet<number>; fx?: DayFx; change?: Record<string, Partial<ImportInstrument>>; broker?: string }
function read(data: string | Cell[][], { existing = [], options = {}, accepted, fx = dayFx, change = {}, broker }: Read = {}) {
  const rows = typeof data === 'string' ? parseCsv(data) : data, found = detectImportFormat(rows)!;
  const parsed = readImportFormat(found.format, rows, found.headerIndex, importOptionsSchema.parse({ columns: {}, ...options }));
  const instruments = formatInstruments(parsed, existing).map((i) => applyInstrumentChange(i, change[i.key]));
  return { id: found.format.id, headerIndex: found.headerIndex, instruments, rows: previewFormat(parsed, instruments, accepted, fx, broker) };
}
/** Tipo, valor, cantidad, precio, divisa, cambio, importe (€), comisión, retención de origen, de España y fecha. */
type Op = [type: string, ticker: string, shares: number | null, price: number | null, currency: string, fx: number, eur: number, fees: number, foreign: number | null, spain: number | null, date: string];
/** Una fila: su operación; «duda» o «error» y parte de su aviso; o «omitida». */
type Expected = Op | string;
function saved(result: ReturnType<typeof read>): Expected[] {
  return result.rows.map((r): Expected => {
    const o = r.operation;
    if (!o) return r.skipped ? 'omitida' : `${r.doubt ? 'duda' : 'error'}: ${r.errors[0]}`;
    return [o.type, o.ticker, o.shares, o.price && +o.price.toFixed(6), result.instruments.find((i) => i.ticker === o.ticker)!.currency, o.fxRate, o.amountEur, o.fees, o.withholdingForeign, o.withholdingEs, o.date];
  });
}
const like = (all: Expected[]) => all.map((e): unknown => typeof e === 'string' && e.includes(':') ? expect.stringContaining(e.split(': ')[1]!) : e);

// Las muestras «dr» son de los proyectos «degiro-reader»/«dr» y las «gf», de «Export-To-Ghostfolio», anonimizadas; citadas en noche-mejoras/pt-ronda/r6-z4/fuentes.
const DEGIRO_ES = `Fecha,Hora,Producto,ISIN,Bolsa de,Centro de ejecución,Número,Precio,,Valor local,,Valor,,Tipo de cambio,Costes de transacción,,Total,,ID Orden
08-11-2024,19:52,ACME ENERGY CORP,XX0000000001,NSY,BATS,1,22.2000,USD,-22.20,USD,-20.74,EUR,1.0702,,EUR,-20.74,EUR,aaaa1111-2222-3333-4444-555566667777
08-11-2024,19:52,ACME ENERGY CORP,XX0000000001,NSY,BATS,7,22.2000,USD,-155.40,USD,-145.21,EUR,1.0702,-2.00,EUR,-147.21,EUR,aaaa1111-2222-3333-4444-555566667777
23-10-2024,19:12,BETA CHIPS INC,XX0000000002,TDG,XGAT,5,141.0000,EUR,-705.00,EUR,-705.00,EUR,,-3.90,EUR,-708.90,EUR,bbbb2222-3333-4444-5555-666677778888
13-09-2024,15:30,ACME ENERGY CORP,XX0000000001,NSY,XNYS,-58,9.1000,USD,527.80,USD,475.76,EUR,1.1094,-2.00,EUR,473.76,EUR,dddd4444-5555-6666-7777-88889999aaaa
07-07-2023,00:00,ZETA ENERGY SA-RTS,XX0000000009,MAD,,42,0.0000,EUR,0.00,EUR,0.00,EUR,,,EUR,0.00,EUR,`;
const DEGIRO_V2 = `Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,Tipo de cambio,Comisión AutoFX,Costes de transacción y/o externos EUR,Total EUR,ID Orden,
17-01-2023,15:30,INTEL CORP,US4581401001,NDQ,XNAS,-161,"30,2000",USD,"4862,20",USD,"4475,96","1,0863","-11,19","-1,00","4463,77",,a1b2c3d4-e5f6-7890-abcd-111111111111
03-10-2022,17:19,INTEL CORP,US4581401001,NDQ,SOHO,31,"26,9600",USD,"-835,76",USD,"-849,35","0,9840","-2,12","-1,00","-852,48",,b2c3d4e5-f6a7-8901-bcde-222222222222
02-12-2021,20:59,INTEL CORP,US4581401001,NDQ,CDED,6,"49,5600",USD,"-297,36",USD,"-263,22","1,1297","-0,26",,"-263,48",c5d6e7f8-a9b0-1234-cdef-ffffffffffff`;
const DEGIRO_EN = `Date,Time,Product,ISIN,Reference exchange,Venue,Quantity,Price,,Local value,,Value,,Exchange rate,Transaction and/or third party fees,,Total,,Order ID
14-03-2025,15:35,APPLE INC. - COMMON ST,US0378331005,NDQ,XNAS,10,213.4900,USD,-2134.90,USD,-1961.33,EUR,1.0885,-2.00,EUR,-1963.33,EUR,a1a1
21-03-2025,09:40,BP PLC,GB0007980591,LSE,XLON,100,431.2000,GBX,-43120.00,GBX,-513.33,EUR,84.0000,-4.90,EUR,-518.23,EUR,a4a4
25-03-2025,00:00,NVIDIA,US67066G1040,NDQ,,-10,1000.0000,USD,10000.00,USD,9200.00,EUR,1.0870,,,9200.00,EUR,
25-03-2025,00:00,NVIDIA,US67066G1040,NDQ,,100,100.0000,USD,-10000.00,USD,-9200.00,EUR,1.0870,,,-9200.00,EUR,`;
const DEGIRO_ACCOUNT_ES = `Fecha,Hora,Fecha valor,Producto,ISIN,Descripción,Tipo,Variación,,Saldo,,ID Orden
14-06-2024,09:45,13-06-2024,,,"Transferir desde su Cuenta de Efectivo en flatexDEGIRO Bank: 283,1 EUR",,,,EUR,4629.66,
14-06-2024,09:45,13-06-2024,FLATEX EURO BANKACCOUNT,NLFLATEXACNT,Degiro Cash Sweep Transfer,,EUR,283.10,EUR,4912.76,
12-01-2024,07:31,11-01-2024,ALPHA SEMICON ADR,XX0000000001,Dividendo,,USD,2.42,USD,2.42,
12-01-2024,07:31,11-01-2024,ALPHA SEMICON ADR,XX0000000001,Retención del dividendo,,USD,-0.51,USD,1.91,
04-01-2024,07:53,02-01-2024,GAMMA POWER SA,ES0000000003,Dividendo,,EUR,12.50,EUR,633.51,
04-01-2024,07:53,02-01-2024,GAMMA POWER SA,ES0000000003,Retención del dividendo,,EUR,-2.38,EUR,621.01,
27-02-2024,15:08,27-02-2024,EPSILON GAS SA,XX0000000005,Spanish Transaction Tax,,EUR,-0.40,EUR,1189.58,`;
const DEGIRO_ACCOUNT_EN = `Date,Time,Value date,Product,ISIN,Description,FX,Change,,Balance,,Order Id
14-06-2024,09:45,13-06-2024,,,Degiro Cash Sweep Transfer,,EUR,"283,10",EUR,"4912,76",
12-01-2024,07:31,11-01-2024,ALPHA SEMICON ADR,XX0000000001,Dividend,,USD,"2,42",USD,"2,42",
12-01-2024,07:31,11-01-2024,ALPHA SEMICON ADR,XX0000000001,Dividend Tax,,USD,"-0,51",USD,"1,91",
15-12-2022,16:55,15-12-2022,VICI PROPERTIES INC. C,US9256521090,FX Credit,"1,0624",USD,"33,90",USD,"0,00",5925d76b-eb36-46e3-
,,,,,,,,,,,b017-a61a6d03c3e7
15-12-2022,16:55,15-12-2022,VICI PROPERTIES INC. C,US9256521090,FX Debit,,EUR,"-31,91",EUR,"0,07",5925d76b-eb36-46e3-b017-a61a6d03c3e7
15-12-2022,16:55,15-12-2022,VICI PROPERTIES INC. C,US9256521090,DEGIRO Transaction and/or third party fees,,EUR,"-1,00",EUR,"31,98",5925d76b-eb36-46e3-b017-a61a6d03c3e7
15-12-2022,16:55,15-12-2022,VICI PROPERTIES INC. C,US9256521090,"Buy 1 VICI Properties@33,9 USD (US9256521090)",,USD,"-33,90",USD,"-33,90",5925d76b-eb36-46e3-b017-a61a6d03c3e7`;
const IBKR = `Statement,Header,Field Name,Field Value
Statement,Data,Title,Activity Statement
Account Information,Data,Base Currency,EUR
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Stocks,EUR,SAN,"2025-03-14, 10:30:00","1,200",5.1,5,-6120,-3.06,6123.06,0,-120,O
Trades,Data,Order,Stocks,USD,AAPL,"2025-03-14, 15:30:00",10,213.49,213,-2134.9,-1,2135.9,0,-4.9,O;P
Trades,Data,Trade,Stocks,USD,AAPL,"2025-03-14, 15:30:00",10,213.49,213,-2134.9,-1,2135.9,0,-4.9,O;P
Trades,Data,Order,Stocks,USD,AAPL,"2025-03-20, 15:40:00",-4,214.1,214,856.4,-1.02,-854.36,1.02,0.4,C
Trades,Data,ClosedLot,Stocks,USD,AAPL,2025-03-14,4,213.59,,,,854.36,1.02,,ST
Trades,SubTotal,,Stocks,USD,AAPL,,6,,,-1278.5,-2.02,1281.54,1.02,-4.5,
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,,Proceeds,Comm in EUR,,,MTM in EUR,Code
Trades,Data,Order,Forex,USD,EUR.USD,"2025-03-14, 10:20:00","-1,000",1.0885,,1088.5,-1.8,,,0.1,
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Equity and Index Options,USD,AAPL 20JUN25 200 C,"2025-04-14, 10:20:00",1,5.5,5.4,-550,-0.65,550.65,0,-10,O
Corporate Actions,Header,Asset Category,Currency,Report Date,Date/Time,Description,Quantity,Proceeds,Value,Realized P/L,Code
Corporate Actions,Data,Stocks,USD,2025-06-10,"2025-06-09, 20:25:00","NVDA(US67066G1040) Split 10 for 1 (NVDA, NVIDIA CORP, US67066G1040)",90,0,0,0,
Dividends,Header,Currency,Date,Description,Amount
Dividends,Data,USD,2025-05-15,AAPL(US0378331005) Cash Dividend USD 0.26 per Share (Ordinary Dividend),1.56
Dividends,Data,Total,,,1.56
Withholding Tax,Header,Currency,Date,Description,Amount,Code
Withholding Tax,Data,USD,2025-05-15,AAPL(US0378331005) Cash Dividend USD 0.26 per Share - US Tax,-0.23,`;
const FLEX = `"ClientAccountID","CurrencyPrimary","FXRateToBase","AssetClass","Symbol","Description","ISIN","DateTime","TradeDate","Quantity","TradePrice","TradeMoney","Taxes","IBCommission","IBCommissionCurrency","NetCash","Buy/Sell","Notes/Codes","LevelOfDetail"
"U1","USD","0.91870","STK","AAPL","APPLE INC","US0378331005","20250314;153000","20250314","10","213.49","2134.9","0","-1","USD","-2135.9","BUY","O","EXECUTION"
"U1","GBP","1.18900","STK","BP.","BP PLC","GB0007980591","20250321;104000","20250321","100","4.312","431.2","-2.16","-3","GBP","-436.36","BUY","O","EXECUTION"
"U1","USD","0.92130","CASH","EUR.USD","EUR.USD","","20250323;154000","20250323","-1000","1.0885","-1088.5","0","-2","EUR","","SELL","","EXECUTION"
"U1","USD","0.92130","OPT","AAPL  250620C00200000","AAPL 20JUN25 200 C","","20250323;154000","20250323","1","5.5","550","0","-1","USD","","BUY","","EXECUTION"`;
const FLEX_CASH = `"Type","SettleDate","ISIN","Description","Amount","CurrencyPrimary"
"Dividends","20230623","US9220427424","VT(US9220427424) CASH DIVIDEND USD 0.6504 PER SHARE (Ordinary Dividend)","137.23","USD"
"Withholding Tax","20230913","CH0111762537","SMMCHA(80486947) CASH DIVIDEND CHF 5.99 PER SHARE - CH TAX","-14.68","CHF"
"Withholding Tax","20230623","US9220427424","VT(US9220427424) CASH DIVIDEND USD 0.6504 PER SHARE - US TAX","-20.58","USD"
"Dividends","20230913","CH0111762537","SMMCHA(CH0111762537) CASH DIVIDEND CHF 0.69 PER SHARE (Return of Capital)","4.83","CHF"
"Dividends","20230913","CH0111762537","SMMCHA(80486947) CASH DIVIDEND CHF 5.99 PER SHARE (Ordinary Dividend)","41.93","CHF"`;
const HISTORY = `Summary,Data,Base Currency,EUR
Transaction History,Header,Date,Account,Description,Transaction Type,Symbol,Quantity,Price,Price Currency,Gross Amount ,Commission,Net Amount
Transaction History,Data,2025-05-15,U***1,AAPL(US0378331005) Cash Dividend USD 0.26 per Share - US Tax,Foreign Tax Withholding,AAPL,-,-,-,-0.35,-,-0.35
Transaction History,Data,2025-05-15,U***1,AAPL(US0378331005) Cash Dividend USD 0.26 per Share (Ordinary Dividend),Dividend,AAPL,-,-,-,2.32,-,2.32
Transaction History,Data,2025-05-14,U***1,APPLE INC,Sell,AAPL,-5.0,228.5,USD,1049.1,-0.92,1048.18
Transaction History,Data,2025-03-14,U***1,APPLE INC,Buy,AAPL,10.0,213.49,USD,-1961.33,-0.92,-1962.25
Transaction History,Data,2025-03-13,U***1,Electronic Fund Transfer,Deposit,-,-,-,-,5000.0,-,5000.0`;
const T212 = `Action,Time,ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Currency conversion fee,Currency (Currency conversion fee),Merchant name,Merchant category
Card debit,2025-04-30 07:11:18,,,,,card-001,,,,,,,-32.79,EUR,,,SHOP,RETAIL_STORES
Market buy,2025-05-05 08:00:00,XX0000000001,ALFA,"Alpha Battery Systems",,ord-001,30.9760400000,1.2400000000,USD,1.13137819,,,34.00,EUR,0.05,EUR,,
Limit sell,2025-06-10 14:46:42,XX0000000002,BRAV,"Bravo Water Utilities",,ord-006,4.0000000000,51.5000000000,EUR,1.00000000,14.00,EUR,206.00,EUR,,EUR,,
Dividend (Ordinary),2025-03-15 00:00:00,XX0000000101,ORIO,"Orion Foods Inc",Quarterly cash dividend,div-001,,,USD,1.08650000,,,9.71,USD,,USD,,
Dividend (Dividend tax),2025-03-15 00:00:00,XX0000000101,ORIO,"Orion Foods Inc",US withholding tax,divtax-001,,,USD,1.08650000,,,-1.46,USD,,USD,,`;
const T212_OLD = `Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Withholding tax,Currency (Withholding tax),Notes,ID,Currency conversion fee,Currency (Currency conversion fee)
Market buy,2025-03-18 14:30:03.613,GB0007980591,BP.,"BP",100,431.20,GBX,84.0,,"EUR",514.10,"EUR",,,,E1,0.77,EUR
Dividend (Ordinary),2025-05-15 12:05:25,US0378331005,AAPL,"Apple",10,0.221,USD,Not available,,,2.03,"EUR",0.39,USD,,,,
Stock split close,2025-03-24 07:24:24.095,CA46500E8678,ISOU,"IsoEnergy",29.8047800000,2.070473,USD,1.03401461,0.00,"EUR",59.68,"EUR",,,,,,
Stock split open,2025-03-24 07:24:24.104,CA46500E8678,ISOU,"IsoEnergy",7.4511950000,8.281893,USD,1.03401474,,"EUR",59.68,"EUR",,,,,,`;
const TR = `"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description"
"2025-01-01T00:53:12.791610Z","2025-01-01","DEFAULT","CASH","INTEREST_PAYMENT","","","","","","64.640000","","0.00","EUR","","","","Interest payment Booking"
"2025-02-25T05:53:50.091Z","2025-02-21","DEFAULT","CORPORATE_ACTION","MERGER","FUND","Global Index Fund","LU0000000001","-0.5919510000","","","","","","","","","MERGER LU0000000001"
"2025-05-05T08:43:55.972Z","2025-05-05","DEFAULT","TRADING","BUY","STOCK","Acme Corp","US0000001001","1.0000000000","179.880000","-179.88","-1.00","","EUR","","","","Buy trade"
"2025-05-13T17:42:17.197Z","2025-05-13","DEFAULT","TRADING","SELL","STOCK","Acme Corp","US0000001001","-2.0000000000","190.080000","380.16","-1.00","","EUR","","","","Sell trade"
"2025-05-15T09:18:54.920906Z","2025-05-15","DEFAULT","CASH","DIVIDEND","STOCK","Acme Corp","US0000001001","2.0640000000","","0.480000","","-0.07","EUR","0.54","USD","0.891742","Cash Dividend"
"2025-05-18T17:13:09.302Z","2025-05-18","DEFAULT","TRADING","BUY","CRYPTO","Bitcoin","BTC","0.0010490000","95302.750000","-99.97","-1.00","","EUR","","","","Buy trade"
"2025-05-30T07:31:26.975Z","2025-05-30","DEFAULT","TRADING","BUY","STOCK","Iberian Energy","ES0000003001","210.2607230000","11.890000","-2500.00","-1.00","-5.00","EUR","","","","Buy trade"`;
const TR_OLD = `Fecha;Tipo;Valor (neto);Nota;ISIN;Acciones;Tasas;Impuestos
2024-11-26;Ingreso;0,01;;;;;
2024-07-23;Compra;-5;FTSE Developed World USD (Dist);IE00BKX55T58;0,052361;;
2024-11-29;Venta;10,799;FTSE Developed World USD (Dist);IE00BKX55T58;0,104341;;
2024-09-25;Dividendo;0,03;FTSE Developed World USD (Dist);IE00BKX55T58;;;
2024-12-10;Venta;86,71;Tesla;US88160R1014;0,2625;-1;`;
const SCHWAB = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"05/14/2025","Sell","AAPL","APPLE INC","5","$228.50","$0.03","$1,142.47"
"04/16/2025 as of 04/14/2025","NRA Tax Adj","AAPL","APPLE INC","","","","-$0.38"
"04/14/2025","Qualified Dividend","AAPL","APPLE INC","","","","$2.50"
"04/01/2025","Reinvest Shares","SCHD","SCHWAB US DIVIDEND EQUITY ETF","0.8123","$27.10","","-$22.01"
"03/20/2025","Stock Split","NVDA","NVIDIA CORP","90","","",""
"03/18/2025","Sell Short","TSLA","TESLA INC","5","$250.00","$0.03","$1,249.97"
"03/17/2025","Buy to Open","AAPL 06/20/2025 200.00 C","CALL APPLE INC $200 EXP 06/20/25","1","$5.50","$0.66","-$550.66"
"10/30/2023","Credit Interest","","SCHWAB1 INT 09/28-10/29","","","","$1.63"
"Transactions Total","","","","","","","-$210,000.00"`;
const FIDELITY = `\uFEFF\n\nRun Date,Action,Symbol,Description,Type,Quantity,Price ($),Commission ($),Fees ($),Accrued Interest ($),Amount ($),Cash Balance ($),Settlement Date
07/14/2025,"YOU BOUGHT APPLE INC (AAPL) (Cash)",AAPL,"APPLE INC",Cash,10,213.49,,,,-2134.90,Processing,07/15/2025
07/21/2025,"YOU SOLD APPLE INC (AAPL) (Cash)",AAPL,"APPLE INC",Cash,-4,228.50,,0.03,,913.97,1000.00,07/22/2025
06/30/2025,"REINVESTMENT FIDELITY U.S. BOND INDEX FUND (FXNAX) (Cash)",FXNAX,"FIDELITY U.S. BOND INDEX FUND",Cash,228.858,10.44,,,,-2389.28,--,
06/28/2025,"FOREIGN TAX PAID TAIWAN SEMICONDUCTOR (TSM) (Cash)",TSM,"TAIWAN SEMICONDUCTOR",Cash,0.000,,,,,-1.20,--,
06/28/2025,"DIVIDEND RECEIVED TAIWAN SEMICONDUCTOR (TSM) (Cash)",TSM,"TAIWAN SEMICONDUCTOR",Cash,0.000,,,,,5.70,--,
06/20/2025,"DISTRIBUTION NVIDIA (NVDA) (Cash)",NVDA,"NVIDIA",Cash,90,,,,,,--,
06/18/2025,"Electronic Funds Transfer Received (Cash)", ,"No Description",Cash,0.000,,,,,5000,--,

"The data and information in this spreadsheet is provided to you solely for your use"
Date downloaded 07/25/2025 7:51 pm`;
const XTB = `ID;Type;Time;Symbol;Comment;Amount
530692719;Stocks/ETF purchase;12.04.2024 13:01:45;SPYL.DE;OPEN BUY 34/42.5658 @ 11.7480;-399.43
530691593;Deposit;12.04.2024 13:00:22;;Deposit, id=1;500
524303821;Stocks/ETF sale;02.04.2024 11:42:37;ZAL.DE;CLOSE BUY 1 @ 26.280;26.28
419846716;Stocks/ETF purchase;25.07.2023 20:56:07;GOOGL.US;OPEN BUY 1 @ 122.34;-112.10
623424924;Withholding tax;26.09.2024 11:00:23;GOOGL.US;GOOGL.US USD WHT 15%;-0.33
623424923;Dividend;26.09.2024 11:00:23;GOOGL.US;GOOGL.US USD 0.5000/ SHR;2.23
279465197;Profit/Loss (FX/CFD);22.07.2022 01:22:20;EURUSD;Profit of position #1;0.14
547615089;Stocks/ETF purchase;14.05.2024 17:21:10;FLOA.UK;OPEN BUY 16/16.7399 @ 5.9140;-87.50
244234503;Spin off;13.04.2022 14:50:01;T.US;T.US USD 5.8970/ SHR;21.68`;
const XTB_CLOSED = `Position,Symbol,Type,Volume,Open time,Open price,Close time,Close price,Open origin,Close origin,Purchase value,Sale value,SL,TP,Margin,Commission,Swap,Rollover,Gross P/L,Comment
100,SAN.ES,BUY,10,2025-03-14 10:00:00,5.10,2025-03-20 10:00:00,6.10,Mobile,Mobile,51.00,61.00,,,,0,0,0,10.00,
101,TEF.ES,SELL,100,2025-03-15 10:00:00,4.10,2025-03-21 10:00:00,4.00,Mobile,Mobile,410.00,400.00,,,,0,0,0,10.00,
102,US500,BUY,1,2025-03-15 10:00:00,5000,2025-03-21 10:00:00,5010,Mobile,Mobile,5000,5010,,,250,0,-1,0,10.00,`;
const ETORO = `Closed Positions
Action,Amount,Units,Open Rate,Close Rate,Profit(USD),Open Date,Close Date,Type,Leverage,ISIN
Buy ACME,1000.00,5.0,200.00,220.00,100.00,15/03/2024 09:30:00,20/09/2024 14:00:00,Stocks,1,XX0000000001
Buy GLOBEX,2000.00,10,100.00,90.00,-100.00,01/02/2024 10:00:00,15/06/2024 11:00:00,Stocks,1,XX0000000002
Sell INITECH,1000.00,5.0,200.00,180.00,100.00,15/03/2024 09:30:00,20/09/2024 14:00:00,CFD,2,XX0000000003

Dividends
Date of Payment,Instrument Name,Net Dividend Received (USD),Withholding Tax Amount (USD),ISIN
15/06/2024,ACME,42.50,7.50,XX0000000001`;
const ETORO_ACTIVITY = `Date,Type,Details,Amount,Units,Realized Equity Change,Realized Equity,Balance,Position ID,Asset type,NWA
01/01/2024 05:50:54,Interest Payment,,0.08,-,0.08,"4,581.91",0.00,-,,0.00
02/01/2024 00:10:33,Dividend,NKE/USD,0.17,-,0.17,"4,581.91",99.60,2272508626,Stocks,0.00
09/01/2024 15:30:40,Position closed,OLED/USD,18.43,0.102626,7.37,"4,581.91",0.00,2355395242,Stocks,0.00
09/01/2024 15:37:16,Open Position,KER/EUR,54.425,0.125,0.00,"4,581.91",0.00,2596572937,Stocks,0.00
14/04/2020 14:00:25,Open Position,NKE/USD," 100,00 ",0.398451," 0,00 "," 212,87 "," 12,87 ",1074146905,CFD," 0,00 "`;
const REVOLUT = `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2019-12-02T08:23:08.459586Z,,CASH WITHDRAWAL,,,-$30.93,USD,1.1019
2023-09-22T13:30:10.514Z,O,BUY - MARKET,1.63453043,$52.07,$85.11,USD,1.0665
2023-07-14T13:30:00.797Z,MA,SELL - MARKET,0.1998348,$402.13,$80.34,USD,1.1241
2019-12-13T08:40:00.835101Z,MA,DIVIDEND,,,$0.08,USD,1.1179
2022-08-25T08:27:46.419568Z,TSLA,STOCK SPLIT,0.16431924,,$0,USD,0.0947
2023-09-09T09:21:25.730802Z,TSLA,TRANSFER FROM REVOLUT TRADING LTD TO REVOLUT SECURITIES EUROPE UAB,0.24647886,,$0,USD,0.0902
2025-06-05T07:26:04.809Z,TSLA,BUY - MARKET,0.56217674,€88.94,€50,EUR,1.0000`;
const REVOLUT_CRYPTO = `Symbol,Type,Quantity,Price,Value,Fees,Date
BTC,Buy,0.00056077,"89,162.28 SEK",50.00 SEK,0.00 SEK,"May 5, 2020, 10:10:57 PM"
BTC,Send,0.00056077,"137,211.36 SEK",76.94 SEK,0.00 SEK,"Nov 9, 2020, 3:50:00 AM"
BTC,Buy,0.00027963,"€35,761.54",€10.00,€0.24,"Mar 8, 2022, 2:08:54 PM"
ETH,Stake,0.18580349,"24,185.66 SEK","4,493.77 SEK",0.00 SEK,"Feb 2, 2024, 11:03:12 AM"
ETH,Staking reward,0.00002061,,,,"Jan 15, 2025, 12:23:31 AM"`;
const MYINVESTOR = `Fecha de la orden;ISIN;Importe estimado;Nº de participaciones;Estado
06/07/2025;FR0000447823;1325 EUR;9,139;Finalizada
08/06/2025;IE00B03HCZ61;500 EUR;10,52;Rechazada
07/06/2025;IE00B03HCZ61;500 EUR;10,52;Finalizada`;

// Ronda 7: la forma de cada archivo es la de una muestra de `r7-z4/fuentes` o `a-r7-importar/fuentes`; las cifras, inventadas.
const DEGIRO_EN_SHORT = `Date,Time,Product,ISIN,Reference,Venue,Quantity,Price,,Local value,,Value,,Exchange rate,Transaction and/or third,,Total,,Order ID
13-08-2021,15:30,ACME INC,US0000000001,NDQ,XNAS,8,150.0000,USD,-1200.00,USD,-1000.00,EUR,1.2000,-0.50,EUR,-1000.50,EUR,a1a1
12-08-2021,14:07,WORLD ETF,IE0000000002,XET,XETA,720,6.2500,EUR,-4500.00,EUR,-4500.00,EUR,,,,-4500.00,EUR,b2b2`;
const DEGIRO_DE = `Datum,Uhrzeit,Produkt,ISIN,Referenzbörse,Ausführungsort,Anzahl,Kurs,,Wert in Lokalwährung,,Wert,,Wechselkurs,Transaktionsgebühren,,Gesamt,,Order-ID
17-03-2025,11:20,ACME NV,NL0000000001,EAM,XAMS,3,"650,20",EUR,"-1950,60",EUR,"-1950,60",EUR,,"-4,90",EUR,"-1955,50",EUR,a1a1
15-03-2025,15:31,BETA INC,US0000000002,NDQ,XNAS,-10,"210,50",USD,"2105,00",USD,"1932,61",EUR,"1,0892","-2,00",EUR,"1930,61",EUR,b2b2`;
const DEGIRO_DE_OLD = `Datum,Uhrzeit,Produkt,ISIN,Referenzbörse,Anzahl,,Kurs,,Wert in Lokalwährun,,Wert,Wechselkurs,,Transaktionskost,,Gesamt,Order-ID
20-12-2020,16:18,ACME SE,DE0000000001,XET,-30,EUR,106.0800,EUR,3182.40,EUR,3182.40,,EUR,-2.60,EUR,3179.80,a1a1`;
const T212_UTC = `Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Withholding tax,Currency (Withholding tax),Stamp duty reserve tax,Currency (Stamp duty reserve tax),Currency conversion fee,Currency (Currency conversion fee)
Deposit,2024-01-10 09:00:02+00:00,,,,Initial deposit,D1,,,,,,,1000.00,GBP,,,,,,
Market buy,2024-01-15 08:30:11+00:00,GB0000000001,RR,Acme Holdings,,B1,100.0000000000,840.0000000000,GBX,1.00000000,,,844.20,GBP,,,4.20,GBP,,
Market buy,2024-02-01 14:05:09+00:00,US0000000002,BETA,Beta Inc.,,B2,10.0000000000,108.8500000000,USD,1.29583333,,,842.00,GBP,,,,,2.00,GBP
Dividend (Dividend),2024-03-15 08:00:00+00:00,US0000000002,BETA,Beta Inc.,,V1,10.0000000000,0.2400000000,USD,,,,1.68,GBP,0.36,USD,,,,`;
const IBKR_SPANISH = `Statement,Header,Nombre del campo,Valor del campo
Información sobre la cuenta,Data,Divisa base,EUR
Posiciones abiertas,Header,DataDiscriminator,Categoría de activo,Divisa,Símbolo,Cantidad,Mult.,Precio de coste,Base de coste,Precio de cierre,Valor,PyG no realizadas,Código
Posiciones abiertas,Data,Summary,Acciones,EUR,ACME,45,1,80,3600,81,3645,45,
Operaciones,Header,DataDiscriminator,Categoría de activo,Divisa,Cuenta,Símbolo,Fecha/Hora,Cantidad,Precio trans.,Precio de cier.,Productos,Tarifa/com.,Básico,PyG realizadas,MTM P/G,Código
Operaciones,Data,Order,Warrants,USD,CUENTA1,ACMEW,"2021-04-01, 09:30:00","3,100",1.12,1.18,-3472,-15.5,3487.5,0,186,O
Operaciones,Data,Order,Acciones,EUR,CUENTA1,ACME,"2021-04-13, 17:59:58","1,424",3.91,3.96,-5567.84,-6,5573.84,0,71.2,O;P
Operaciones,SubTotal,,Acciones,EUR,ACME,,,1424,,,-5567.84,-6,5573.84,0,71.2,
Operaciones,Data,Order,Acciones,USD,CUENTA1,BETA,"2021-05-12, 13:54:17","-1,000",7.329,7.18,7329,-2.2,-7000,300,64.2,C;P
Operaciones,Total,,Acciones,EUR,,,,,,,-5567.84,-6,5573.84,0,71.2,
Operaciones,Header,DataDiscriminator,Categoría de activo,Divisa,Cuenta,Símbolo,Fecha/Hora,Cantidad,Precio trans.,,Productos,Com. entrante EUR,,,MTM in EUR,Código
Operaciones,Data,Order,Fórex,USD,CUENTA1,EUR.USD,"2021-05-13, 03:45:14","-2,700",1.2,,3240,-1.6383,,,0.719647,
Acciones corporativas,Header,Categoría de activo,Divisa,Cuenta,Fecha del informe,Fecha/Hora,Descripción,Cantidad,Productos,Valor,PyG realizadas,Código
Acciones corporativas,Data,Acciones,EUR,CUENTA1,2021-10-28,"2021-10-27, 20:25:00","ACME(NL0000000001) Emisión de derechos de dividendos  1 para 1 (ACME.RTS, ACME NV - RIGHTS, NL0000000009)",45,0,0,0,
Dividendos,Header,Divisa,Cuenta,Fecha,Descripción,Cantidad
Dividendos,Data,EUR,CUENTA1,2021-11-23,ACME.RTS(NL0000000009) Dividendo en efectivo EUR 0.14 por acción (Retorno del capital),6.3
Dividendos,Data,USD,CUENTA1,2021-12-03,BETA(US0000000002) Dividendo en efectivo USD 0.25 por acción (Dividendo ordinario),25
Dividendos,Data,Total en EUR,,,,28.27
Retención de impuestos,Header,Divisa,Cuenta,Fecha,Descripción,Cantidad,Código
Retención de impuestos,Data,USD,CUENTA1,2021-12-03,BETA(US0000000002) Dividendo en efectivo USD 0.25 por acción - US Impuestos,-3.75,
Información de instrumento financiero,Header,Categoría de activo,Símbolo,Descripción,Conid,Id. de seguridad,Underlying,Merc. de cotización,Multiplicador,Tipo,Código
Información de instrumento financiero,Data,Acciones,ACME,ACME NV,1,NL0000000001,,AEB,1,COMMON,
Información de instrumento financiero,Data,Acciones,BETA,BETA INC,2,US0000000002,,NYSE,1,COMMON,`;
const ETORO_CONTRACTS = `Date;Type;Details;Amount;Units / Contracts;Realized Equity Change;Realized Equity;Balance;Position ID;Asset type;NWA
02/01/2025 10:00:00;Open Position;ACME/USD;2000;20;0;10000;7998;101;Stocks;0
02/01/2025 10:00:01;Commission;On Open;-10;-;-10;9990;7988;101;Stocks;0
04/01/2025 09:30:00;Open Position;BETA/USD;1000;3;0;9960;3958;103;CFD;0
04/01/2025 09:30:01;Commission;On Open;-5;-;-5;9955;3953;103;CFD;0
08/01/2025 15:00:01;Commission;On Close;-10;-;-10;10436.5;5434.5;101;Stocks;0
08/01/2025 15:00:00;Position closed;ACME/USD;1600;10;600;11636.5;8634.5;101;Stocks;0
20/01/2025 15:00:01;Commission;On Close;-7;-;-7;10436.5;5434.5;101;Stocks;0
20/01/2025 15:00:00;Position closed;ACME/USD;1700;10;700;11636.5;8634.5;101;Stocks;0
21/01/2025 15:00:00;Commission;On Close;-3;-;-3;10436.5;5434.5;999;Stocks;0`;
const XTB_NEW = `Account number;00000000;;;;;;
Cash Operations;;;;;;;
Date from (UTC);2025-01-01 00:00:00;;;;;;
Date to (UTC);2025-06-30 23:59:59;;;;;;
Type;Ticker;Instrument;Time;Amount;ID;Comment;Product
Deposit;;;2025-01-02 09:00:00;2000;1;Deposit;My Trades
Stock purchase;ACME.DE;Acme Corp;2025-01-03 10:00:00;-1.250,00;2;OPEN BUY 25 @ 50.00;My Trades
Stock purchase;ACME.DE;Acme Corp;2025-01-03 10:00:01;-200,00;3;OPEN BUY ACME.DE 2/5 @ 100.00;My Trades
Tax IFTT;ACME.DE;Acme Corp;2025-01-03 10:00:01;-0,60;4;Financial transaction tax;My Trades
Stock sell;ACME.DE;Acme Corp;2025-02-10 11:00:00;330,00;5;CLOSE BUY 6/12 @ 55.00;My Trades
Dividend;BETA.US;Beta Inc;2025-03-14 11:00:00;2,30;6;BETA.US USD 0.5000/ SHR;My Trades
Withholding tax;BETA.US;Beta Inc;2025-03-14 11:00:00;-0,35;7;BETA.US USD WHT 15%;My Trades
Swap;US500;US500;2025-04-10 17:00:00;-0,40;8;Swap of position #500;My Trades
Total;;;;1009,11;;;`;
const FIDELITY_CURRENCY = `Run Date,Account,Account Number,Action,Symbol,Description,Type,Exchange Quantity,Exchange Currency,Currency,Price,Quantity,Exchange Rate,Commission,Fees,Accrued Interest,Amount,Settlement Date
01/08/2026,Mine,Z1,DIVIDEND RECEIVED ACME (ACME) (Cash),ACME,Acme,Cash,0,,USD,,0,0,,,,5.00,
01/05/2026,Mine,Z1,YOU BOUGHT BETA (BETA) (Cash),BETA,Beta,Cash,0,,CHF,15.00,3,0,1.00,0.25,,-46.25,01/06/2026`;

const CASES: [name: string, id: string, csv: string, expected: Expected[], read?: Read][] = [
  ['DEGIRO transacciones, clásico', 'degiro', DEGIRO_ES, [
    ['buy', 'XX0000000001', 1, 22.2, 'USD', 1.0702, 20.74, 0, null, null, '2024-11-08'],
    ['buy', 'XX0000000001', 7, 22.2, 'USD', 1.0702, 147.21, 2.14, null, null, '2024-11-08'],
    ['buy', 'XX0000000002', 5, 141, 'EUR', 1, 708.9, 3.9, null, null, '2024-10-23'],
    ['sell', 'XX0000000001', 58, 9.1, 'USD', 1.1094, 473.76, 2.22, null, null, '2024-09-13'],
    'error: Entrada sin importe']],
  // Comisión: AutoFX y costes, los dos en euros, pasados a dólares (12,19 € · 1,0863).
  ['DEGIRO transacciones, con AutoFX', 'degiro', DEGIRO_V2, [
    ['sell', 'US4581401001', 161, 30.2, 'USD', 1.0863, 4463.77, 13.24, null, null, '2023-01-17'],
    ['buy', 'US4581401001', 31, 26.96, 'USD', 0.984, 852.48, 3.07, null, null, '2022-10-03'],
    ['buy', 'US4581401001', 6, 49.56, 'USD', 1.1297, 263.48, 0.29, null, null, '2021-12-02']]],
  ['DEGIRO transacciones, en inglés, con peniques y un split', 'degiro', DEGIRO_EN, [
    ['buy', 'US0378331005', 10, 213.49, 'USD', 1.0885, 1963.33, 2.18, null, null, '2025-03-14'],
    ['buy', 'GB0007980591', 100, 4.312, 'GBP', 0.84, 518.23, 4.12, null, null, '2025-03-21'],
    'error: Va con el split de la fila 5', 'duda: split de 10 por 1']],
  ['DEGIRO estado de cuenta', 'degiro-cuenta', DEGIRO_ACCOUNT_ES, [
    'omitida', 'omitida', ['dividend', 'XX0000000001', null, null, 'USD', 1.0885, 2.22, 0, 0.47, null, '2024-01-12'], 'omitida',
    ['dividend', 'ES0000000003', null, null, 'EUR', 1, 12.5, 0, null, 2.38, '2024-01-04'], 'omitida', 'error: Impuesto de una compra que no está']],
  ['DEGIRO estado de cuenta, en inglés, con una compra y su orden partida en dos líneas', 'degiro-cuenta', DEGIRO_ACCOUNT_EN, [
    'omitida', ['dividend', 'XX0000000001', null, null, 'USD', 1.0885, 2.22, 0, 0.47, null, '2024-01-12'], 'omitida',
    'omitida', 'omitida', 'omitida', ['buy', 'US9256521090', 1, 33.9, 'USD', 1.0624, 32.91, 1.06, null, null, '2022-12-15']]],
  ['IBKR, extracto de actividad', 'ibkr', IBKR, [
    ['buy', 'SAN', 1200, 5.1, 'EUR', 1, 6123.06, 3.06, null, null, '2025-03-14'],
    ['buy', 'AAPL', 10, 213.49, 'USD', 1.0885, 1962.24, 1, null, null, '2025-03-14'],
    ['sell', 'AAPL', 4, 214.1, 'USD', 1.0885, 785.83, 1.02, null, null, '2025-03-20'],
    'omitida', 'error: Opciones',
    ['split', 'NVDA', null, null, 'USD', 1, 0, 0, null, null, '2025-06-09'],
    ['dividend', 'AAPL', null, null, 'USD', 1.0885, 1.43, 0, 0.21, null, '2025-05-15'], 'omitida']],
  // Comisión y tasa van en libras: (431,20 + 2,16 + 3) / 0,84.
  ['IBKR, Flex de operaciones', 'ibkr-flex', FLEX, [
    ['buy', 'AAPL', 10, 213.49, 'USD', 1.0885, 1962.24, 1, null, null, '2025-03-14'],
    ['buy', 'BP.', 100, 4.312, 'GBP', 0.84, 519.48, 5.16, null, null, '2025-03-21'], 'omitida', 'error: Opciones']],
  ['IBKR, Flex de dividendos', 'ibkr-flex-dividendos', FLEX_CASH, [
    ['dividend', 'VT', null, null, 'USD', 1.0885, 126.07, 0, 18.91, null, '2023-06-23'], 'omitida', 'omitida', 'duda: devolución de capital',
    ['dividend', 'SMMCHA', null, null, 'CHF', 0.95, 44.14, 0, 15.45, null, '2023-09-13']]],
  ['IBKR, historial', 'ibkr-historial', HISTORY, [
    'omitida', ['dividend', 'AAPL', null, null, 'USD', 1, 2.32, 0, 0.35, null, '2025-05-15'],
    ['sell', 'AAPL', 5, 228.5, 'USD', 1.089, 1048.18, 1, null, null, '2025-05-14'],
    ['buy', 'AAPL', 10, 213.49, 'USD', 1.0885, 1962.25, 1, null, null, '2025-03-14'], 'omitida']],
  ['Trading 212, con la retención en su fila', 'trading212', T212, [
    'omitida', ['buy', 'ALFA', 30.97604, 1.24, 'USD', 1.13137819, 34, 0.06, null, null, '2025-05-05'],
    ['sell', 'BRAV', 4, 51.5, 'EUR', 1, 206, 0, null, null, '2025-06-10'],
    ['dividend', 'ORIO', null, null, 'USD', 1.0865, 8.94, 0, 1.34, null, '2025-03-15'], 'omitida']],
  // El total es neto: 2,03 € + 0,39 $ / 1,0885. El split va en dos filas: 7,451195 / 29,80478 = 1 por 4.
  ['Trading 212, con la retención en su columna, peniques y split', 'trading212', T212_OLD, [
    ['buy', 'BP.', 100, 4.312, 'GBP', 0.84, 514.1, 0.65, null, null, '2025-03-18'],
    ['dividend', 'AAPL', null, null, 'USD', 1.0885, 2.39, 0, 0.36, null, '2025-05-15'], 'omitida',
    ['split', 'ISOU', null, null, 'USD', 1, 0, 0, null, null, '2025-03-24']]],
  // La tasa de 5 € de la compra española es parte de su coste.
  ['Trade Republic', 'trade-republic', TR, [
    'omitida', 'error: MERGER', ['buy', 'US0000001001', 1, 179.88, 'EUR', 1, 180.88, 1, null, null, '2025-05-05'],
    ['sell', 'US0000001001', 2, 190.08, 'EUR', 1, 379.16, 1, null, null, '2025-05-13'],
    ['dividend', 'US0000001001', null, null, 'EUR', 1, 0.48, 0, 0.07, null, '2025-05-15'],
    ['buy', 'BTC', 0.001049, 95302.75, 'EUR', 1, 100.97, 1, null, null, '2025-05-18'],
    ['buy', 'ES0000003001', 210.260723, 11.89, 'EUR', 1, 2506, 6, null, null, '2025-05-30']]],
  ['Trade Republic, antiguo', 'trade-republic-antiguo', TR_OLD, [
    'omitida', ['buy', 'IE00BKX55T58', 0.052361, null, 'EUR', 1, 5, 0, null, null, '2024-07-23'],
    ['sell', 'IE00BKX55T58', 0.104341, null, 'EUR', 1, 10.8, 0, null, null, '2024-11-29'],
    ['dividend', 'IE00BKX55T58', null, null, 'EUR', 1, 0.03, 0, null, null, '2024-09-25'],
    ['sell', 'US88160R1014', 0.2625, null, 'EUR', 1, 86.71, 1, null, null, '2024-12-10']]],
  ['Schwab', 'schwab', SCHWAB, [
    ['sell', 'AAPL', 5, 228.5, 'USD', 1.0885, 1049.58, 0.03, null, null, '2025-05-14'], 'omitida',
    ['dividend', 'AAPL', null, null, 'USD', 1.0885, 2.3, 0, 0.35, null, '2025-04-14'],
    ['buy', 'SCHD', 0.8123, 27.1, 'USD', 1.0885, 20.22, 0, null, null, '2025-04-01'],
    'error: Stock Split', 'error: en corto', 'error: Opciones', 'omitida']],
  ['Fidelity', 'fidelity', FIDELITY, [
    ['buy', 'AAPL', 10, 213.49, 'USD', 1.0885, 1961.32, 0, null, null, '2025-07-14'],
    ['sell', 'AAPL', 4, 228.5, 'USD', 1.0885, 839.66, 0.03, null, null, '2025-07-21'],
    ['buy', 'FXNAX', 228.858, 10.44, 'USD', 1.0885, 2195.02, 0, null, null, '2025-06-30'], 'omitida',
    ['dividend', 'TSM', null, null, 'USD', 1.0885, 5.24, 0, 1.1, null, '2025-06-28'], 'error: DISTRIBUTION', 'omitida']],
  // La cuenta va en euros: lo dicen los valores alemanes, que cuadran sin cambio. De Londres no se sabe la divisa.
  ['XTB, operaciones de efectivo', 'xtb', XTB, [
    ['buy', 'SPYL.DE', 34, 11.748, 'EUR', 1, 399.43, 0, null, null, '2024-04-12'], 'omitida',
    ['sell', 'ZAL.DE', 1, 26.28, 'EUR', 1, 26.28, 0, null, null, '2024-04-02'],
    ['buy', 'GOOGL.US', 1, 122.34, 'USD', 1.0913, 112.1, 0, null, null, '2023-07-25'], 'omitida',
    ['dividend', 'GOOGL.US', null, null, 'USD', 1, 2.23, 0, 0.33, null, '2024-09-26'], 'omitida',
    'error: no dice la divisa de este valor', 'error: Spin off']],
  ['XTB, posiciones cerradas: dos operaciones por fila', 'xtb-cerradas', XTB_CLOSED, [
    ['buy', 'SAN.ES', 10, 5.1, 'EUR', 1, 51, 0, null, null, '2025-03-14'],
    ['sell', 'SAN.ES', 10, 6.1, 'EUR', 1, 61, 0, null, null, '2025-03-20'], 'error: en corto', 'error: Opciones']],
  // La segunda no cuadra (10 · 100 no son 2000 $): entra en duda. Dividendo: 42,50 $ netos y 7,50 $ retenidos.
  ['eToro, posiciones cerradas y dividendos', 'etoro', ETORO, [
    ['buy', 'XX0000000001', 5, 200, 'USD', 1.0885, 918.7, 0, null, null, '2024-03-15'],
    ['sell', 'XX0000000001', 5, 220, 'USD', 1.0885, 1010.56, 0, null, null, '2024-09-20'], 'duda: no cuadra', 'duda: no cuadra', 'error: Opciones',
    ['dividend', 'XX0000000001', null, null, 'USD', 1.0885, 45.93, 0, 6.89, null, '2024-06-15']]],
  // KER cotiza en euros y se paga en dólares: 54,425 $ / 1,0885 = 50 €, a 400 € cada una.
  ['eToro, movimientos', 'etoro', ETORO_ACTIVITY, [
    'omitida', 'duda: neto', ['sell', 'OLED', 0.102626, 179.584121, 'USD', 1.0885, 16.93, 0, null, null, '2024-01-09'],
    ['buy', 'KER', 0.125, 400, 'EUR', 1, 50, 0, null, null, '2024-01-09'], 'error: Opciones']],
  ['Revolut, inversión', 'revolut', REVOLUT, [
    'omitida', ['buy', 'O', 1.63453043, 52.07, 'USD', 1.0665, 79.8, 0, null, null, '2023-09-22'],
    ['sell', 'MA', 0.1998348, 402.13, 'USD', 1.1241, 71.47, 0, null, null, '2023-07-14'], 'duda: puede ser neto', 'error: STOCK SPLIT', 'omitida',
    ['buy', 'TSLA', 0.56217674, 88.94, 'EUR', 1, 50, 0, null, null, '2025-06-05']]],
  // Comprado en coronas y en euros: todo pasa a euros con el cambio de su día (89.162,28 / 11).
  ['Revolut, cripto', 'revolut-cripto', REVOLUT_CRYPTO, [
    ['buy', 'BTC', 0.00056077, 8105.661818, 'EUR', 1, 4.55, 0, null, null, '2020-05-05'], 'error: Send',
    ['buy', 'BTC', 0.00027963, 35761.54, 'EUR', 1, 10.24, 0.24, null, null, '2022-03-08'], 'omitida', 'error: Recompensa']],
  ['MyInvestor, órdenes', 'myinvestor', MYINVESTOR, [
    ['buy', 'FR0000447823', 9.139, null, 'EUR', 1, 1325, 0, null, null, '2025-07-06'], 'omitida',
    ['buy', 'IE00B03HCZ61', 10.52, null, 'EUR', 1, 500, 0, null, null, '2025-06-07']], { options: { defaultType: 'buy' } }],
  ['DEGIRO transacciones, en inglés, con «Reference»', 'degiro', DEGIRO_EN_SHORT, [
    ['buy', 'US0000000001', 8, 150, 'USD', 1.2, 1000.5, 0.6, null, null, '2021-08-13'],
    ['buy', 'IE0000000002', 720, 6.25, 'EUR', 1, 4500, 0, null, null, '2021-08-12']]],
  ['DEGIRO transacciones, en alemán', 'degiro', DEGIRO_DE, [
    ['buy', 'NL0000000001', 3, 650.2, 'EUR', 1, 1955.5, 4.9, null, null, '2025-03-17'],
    ['sell', 'US0000000002', 10, 210.5, 'USD', 1.0892, 1930.61, 2.18, null, null, '2025-03-15']]],
  ['DEGIRO transacciones, en alemán, con la divisa delante', 'degiro', DEGIRO_DE_OLD, [
    ['sell', 'DE0000000001', 30, 106.08, 'EUR', 1, 3179.8, 2.6, null, null, '2020-12-20']]],
  // Cuenta en libras: el cambio del archivo es contra la libra, y vale el del día. 844,20 £ / 0,84.
  ['Trading 212, con «Time (UTC)» y la cuenta en libras (294)', 'trading212', T212_UTC, [
    'omitida', ['buy', 'RR', 100, 8.4, 'GBP', 0.84, 1005, 4.2, null, null, '2024-01-15'],
    ['buy', 'BETA', 10, 108.85, 'USD', 1.0885, 1002.38, 2.59, null, null, '2024-02-01'],
    ['dividend', 'BETA', null, null, 'USD', 1.0885, 2.33, 0, 0.33, null, '2024-03-15']]],
  ['IBKR, extracto de actividad en español (295)', 'ibkr', IBKR_SPANISH, [
    'error: Opciones', ['buy', 'ACME', 1424, 3.91, 'EUR', 1, 5573.84, 6, null, null, '2021-04-13'],
    ['sell', 'BETA', 1000, 7.329, 'USD', 1.0885, 6731.1, 2.2, null, null, '2021-05-12'], 'omitida', 'error: Emisión de derechos',
    'duda: devolución de capital', ['dividend', 'BETA', null, null, 'USD', 1.0885, 22.97, 0, 3.45, null, '2021-12-03'], 'omitida']],
  // Cada comisión va con la operación de su posición y su hora: (2000 + 10) / 1,0885.
  ['eToro, movimientos con «Units / Contracts» y comisiones', 'etoro', ETORO_CONTRACTS, [
    ['buy', 'ACME', 20, 100, 'USD', 1.0885, 1846.58, 10, null, null, '2025-01-02'], 'omitida', 'error: Opciones', 'omitida', 'omitida',
    ['sell', 'ACME', 10, 160, 'USD', 1.0885, 1460.73, 10, null, null, '2025-01-08'], 'omitida',
    ['sell', 'ACME', 10, 170, 'USD', 1.0885, 1555.35, 7, null, null, '2025-01-20'], 'error: Comisión sin su operación']],
  ['XTB, operaciones de efectivo, extracto nuevo', 'xtb', XTB_NEW, [
    'omitida', ['buy', 'ACME.DE', 25, 50, 'EUR', 1, 1250, 0, null, null, '2025-01-03'],
    ['buy', 'ACME.DE', 2, 100, 'EUR', 1, 200.6, 0.6, null, null, '2025-01-03'], 'omitida',
    ['sell', 'ACME.DE', 6, 55, 'EUR', 1, 330, 0, null, null, '2025-02-10'],
    ['dividend', 'BETA.US', null, null, 'USD', 1, 2.3, 0, 0.35, null, '2025-03-14'], 'omitida', 'omitida', 'omitida']],
  ['Fidelity, con la divisa en su columna', 'fidelity', FIDELITY_CURRENCY, [
    ['dividend', 'ACME', null, null, 'USD', 1.0885, 4.59, 0, null, null, '2026-01-08'],
    ['buy', 'BETA', 3, 15, 'CHF', 0.95, 48.68, 1.25, null, null, '2026-01-05']]],
];

describe('formatos conocidos: cada muestra, campo por campo', () => {
  it.each(CASES)('%s', (_name, id, csv, expected, how) => {
    const result = read(csv, how);
    expect(result.id).toBe(id);
    expect(saved(result)).toEqual(like(expected));
  });
  it.each(CASES)('%s: con las columnas a mano se parte de las suyas, y ninguna fila se repite', (_name, _id, csv, _expected, how) => {
    const rows = parseCsv(csv), { format, headerIndex } = detectImportFormat(rows)!, columns = formatColumns(format, rows[headerIndex]!);
    expect(columns.date).toBeDefined();
    expect(new Set(Object.values(columns)).size).toBe(Object.keys(columns).length);
    const keys = read(csv, how).rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it.each(CASES)('%s: al mes siguiente, lo ya importado se reconoce', (_name, _id, csv, _expected, how) => {
    const first = read(csv, how), operations = first.rows.flatMap((r) => r.operation ? [r.operation] : []);
    const existing = first.instruments.filter((i) => operations.some((o) => o.ticker === i.ticker)).map(({ key: _, problem: __, file: ___, ...i }) => i);
    // El cambio del día se vuelve a pedir y puede variar un poco.
    const again = read(csv, { ...how, existing, fx: (c, d) => dayFx(c, d)! * 1.001 });
    const same = sameOperations(again.rows, { registered: operations, existing, incoming: again.instruments });
    expect(again.rows.filter((r) => r.operation && (!same.has(r) || same.asked.has(r)))).toEqual([]);
  });
  it('las muestras no llevan datos personales', () => {
    for (const [, , csv] of CASES) expect(csv).not.toMatch(/[A-Z]{2}\d{2}[ \d]{16,}|@[a-z]+\.[a-z]|\bU\d{6,}/);
  });
  it('un archivo corriente no se toma por ninguno', () => {
    for (const head of ['Fecha;Ticker;Tipo;Cantidad;Precio;Importe EUR', 'Fecha operación;Valor;Mercado;Operación;Nº Títulos;Precio;Importe', 'Fecha;Tipo Movimiento;Tipo Operación;Valor;ISIN;Títulos;Precio;Comisión;Importe',
      'Fecha;Ticker;Tipo;Acciones;Precio;Comisiones;Cambio;Importe €;Ret. España;Ret. origen;Split;Bróker;Notas;Divisa;ISIN;Nombre', 'Date,Symbol,Type,Quantity,Price,Fees,Amount,Currency'])
      expect(detectImportFormat(parseCsv(head))).toBeNull();
    expect(IMPORT_FORMATS.map((f) => f.id)).toHaveLength(new Set(IMPORT_FORMATS.map((f) => f.id)).size);
  });
});

describe('formatos conocidos: lo que se sale de la muestra', () => {
  const op = (r: ReturnType<typeof read>, i = 0) => r.rows[i]!;
  it('el cambio de ISIN de DEGIRO (242): las dos en duda; marcadas, entran como venta y compra', () => {
    const csv = DEGIRO_EN.replace('US67066G1040,NDQ,,100', 'US0000000099,NDQ,,100');
    expect(saved(read(csv)).slice(2)).toEqual(like(['duda: cambio de ISIN', 'duda: cambio de ISIN']));
    expect(read(csv, { accepted: new Set([4, 5]) }).rows.slice(2).map((r) => r.operation?.type)).toEqual(['sell', 'buy']);
  });
  it('el split de DEGIRO, marcado, entra con su ratio y sin importes; un contrasplit también', () => {
    expect(op(read(DEGIRO_EN, { accepted: new Set([5]) }), 3).operation).toMatchObject({ type: 'split', splitRatio: 10, amountEur: 0, shares: null, price: null, fxRate: 1, fees: 0 });
    const reverse = DEGIRO_EN.replace('-10,1000.0000', '-100,100.0000').replace(',100,100.0000,USD,-10000', ',10,1000.0000,USD,-10000');
    expect(op(read(reverse, { accepted: new Set([5]) }), 3).operation).toMatchObject({ type: 'split', splitRatio: 0.1 });
  });
  it('las «corp action» de eToro: el split entra una vez con su ratio, y lo demás se dice (453)', () => {
    const row = (day: string, type: string, details: string, id: number, kind = 'Stocks') => `${day} 06:17:00,${type},${details},0.00 ,-,0.00 ,"3,308.94 ",0.53 ,${id},${kind},0.00 `;
    const csv = [ETORO_ACTIVITY.split('\n')[0], row('09/06/2024', 'corp action: Split', 'NVDA/USD 10:1', 1), row('09/06/2024', 'corp action: Split', 'NVDA/USD 10:1', 2), row('02/07/2024', 'corp action: Split', 'SPCE/USD 1:20', 3), row('03/07/2024', 'corp action: Merger', 'VMW/USD', 4), row('04/07/2024', 'corp action: Split', 'TSLA/USD', 5), row('05/07/2024', 'corp action: Split', 'NVDA/USD 10:1', 6, 'CFD')].join('\n');
    const { rows } = read(csv);
    expect(rows.map((r) => r.operation ? [r.operation.type, r.operation.ticker, r.operation.date, r.operation.splitRatio, r.operation.shares, r.operation.amountEur] : r.skipped ? 'omitida' : `${r.label}: ${r.errors.join()}`)).toEqual([
      ['split', 'NVDA', '2024-06-09', 10, null, 0], 'omitida', ['split', 'SPCE', '2024-07-02', 0.05, null, 0],
      expect.stringMatching(/^VMW: «corp action: Merger» no se importa/), expect.stringMatching(/^TSLA: «corp action: Split» no se importa/), expect.stringContaining('Opciones')]);
    // Ya aplicado desde el aviso de la app, al día siguiente.
    const saved = [{ ...rows[0]!.operation!, date: '2024-06-10', broker: null, source: 'manual' as const }], mine = [instrumentInputSchema.parse({ ticker: 'NVDA', currency: 'USD', isin: 'US67066G1040' })];
    expect(sameOperations(rows, { registered: saved, existing: mine, incoming: [instrumentInputSchema.parse({ ticker: 'NVDA', currency: 'USD' })] }).has(rows[0]!)).toBe(true);
  });
  it('una venta y una compra de verdad el mismo día no son un split', () => {
    const csv = DEGIRO_EN.replace('9200.00,EUR,\n', '9198.00,EUR,b1b1\n').replace(/,,,-9200.00,EUR,$/, ',-2.00,EUR,-9202.00,EUR,b2b2').replace('-10,1000.0000,USD,10000.00', '-100,100.0000,USD,10000.00').replace(',,,9198', ',-2.00,EUR,9198');
    expect(read(csv).rows.map((r) => r.operation?.type)).toEqual(['buy', 'buy', 'sell', 'buy']);
  });
  it('sin el cambio del día se pide el de cada divisa que falta', () => {
    const rows = read(ETORO_ACTIVITY, { fx: () => undefined }).rows;
    expect(rows[3]).toMatchObject({ missingFx: { currency: 'USD', date: '2024-01-09' }, moreFx: [], errors: ['Falta el cambio a euros de ese día.'] });
  });
  it('la divisa que falta se escribe en el valor, y con ella entra', () => {
    const { rows } = read(XTB, { change: { 'FLOA.UK': { currency: 'USD' } } });
    expect(rows[7]!.operation).toMatchObject({ ticker: 'FLOA.UK', price: 5.914, amountEur: 87.5, fxRate: 1.0814 });
    // Con la que no es, el cambio no sale.
    expect(read(XTB, { change: { 'FLOA.UK': { currency: 'GBP' } } }).rows[7]!.doubt).toContain('dan un cambio');
  });
  it('un cobro y su anulación exacta no cuentan, y la retención devuelta se resta', () => {
    const line = (type: string, amount: string) => `"${type}","20230623","US9220427424","VT(US9220427424) CASH DIVIDEND USD 0.65 PER SHARE","${amount}","USD"`;
    const csv = (...l: string[]) => [FLEX_CASH.split('\n')[0], ...l].join('\n');
    const fixed = read(csv(line('Dividends', '100'), line('Dividends', '-100'), line('Dividends', '90'), line('Withholding Tax', '-15'), line('Withholding Tax', '15'), line('Withholding Tax', '-13.5')));
    expect(fixed.rows.map((r) => r.operation ? [r.operation.amountEur, r.operation.withholdingForeign] : r.skipped)).toEqual([true, true, [82.68, 12.4], true, true, true]);
    expect(saved(read(csv(line('Dividends', '-100'))))).toEqual(like(['error: Anula un cobro']));
    expect(saved(read(csv(line('Withholding Tax', '-15'))))).toEqual(like(['error: Retención sin su dividendo']));
  });
  it('un archivo cortado a mitad de fila o de comillas', () => {
    const cut = (csv: string, n: number) => saved(read(csv.slice(0, csv.length - n)));
    expect(cut(DEGIRO_ES.split('\n').slice(0, 3).join('\n'), 60).at(-1)).toMatch(/^error/);
    expect(cut(T212.split('\n').slice(0, 3).join('\n'), 16).at(-1)).toMatch(/^(error|duda)/);
    expect(() => read(`${SCHWAB}\n"05/14`)).toThrow('sin cerrar');
  });
  it('desde Excel, con fechas y números de verdad', () => {
    const [head, ...rest] = parseCsv(DEGIRO_ES), body = rest.map((r) => r.map((v, i): Cell => i === 0 ? new Date(`${v.split('-').reverse().join('-')}T00:00:00Z`) : /^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : v || null));
    expect(saved(read([head!, ...body]))).toEqual(saved(read(DEGIRO_ES)));
  });
  it('la divisa de la cuenta que no es el euro no se toma por euros', () => {
    const chf = DEGIRO_ES.split('\n').slice(0, 2).join('\n').replaceAll('EUR', 'CHF');
    // 20,74 CHF / 0,95; el cambio del archivo es contra el franco y no cuadra.
    expect(read(chf).rows[0]!.operation?.amountEur ?? 21.83).toBe(21.83);
  });
  it('lo elegido a mano para fechas y decimales manda', () => {
    expect(read(REVOLUT_CRYPTO.replace('May 5, 2020, 10:10:57 PM', '05/06/2020')).rows[0]!.errors[0]).toContain('ambigua');
    expect(read(REVOLUT_CRYPTO.replace('May 5, 2020, 10:10:57 PM', '05/06/2020'), { options: { dateFormat: 'mdy' } }).rows[0]!.operation?.date).toBe('2020-05-06');
  });
  it('una fecha futura y una imposible', () => {
    expect(saved(read(DEGIRO_ES.replace('08-11-2024', '08-11-2124').replace('23-10-2024', '31-02-2024'))).filter((e) => typeof e === 'string')).toEqual(like(['duda: futura', 'error: no existe', 'error: Entrada sin importe']));
  });
  it('el bróker escrito a mano va en todas', () => {
    expect(read(DEGIRO_V2, { broker: 'DEGIRO' }).rows.every((r) => r.operation?.broker === 'DEGIRO')).toBe(true);
  });
  describe('costes de XTB en su propia fila (317)', () => {
    const HEAD = 'Type;Ticker;Instrument;Time;Amount;ID;Comment;Product';
    const line = (type: string, day: string, amount: string, id: number, comment: string, ticker = 'ACME.DE') => `${type};${ticker};Acme;${day};${amount};${id};${comment};My Trades`;
    const buy = (id: number, time = '10:00:00', n = 10) => line('Stock purchase', `2025-01-03 ${time}`, `-${n * 50},00`, id, `OPEN BUY ${n} @ 50.00`);
    const sell = line('Stock sell', '2025-02-10 11:00:00', '330,00', 90, 'CLOSE BUY 6/10 @ 55.00');
    const xtb = (...lines: string[]) => read([HEAD, ...lines].join('\n')).rows.map((r) => r.operation ? [r.operation.type, r.operation.amountEur, r.operation.fees] : r.skipped ? '' : r.errors[0]);
    const ask = (what: string) => `No se sabe de qué operación es «${what}»: súmalo a su comisión.`;
    it('la única operación de ese valor ese día: más coste al comprar y menos cobro al vender', () => {
      expect(xtb(buy(1), line('Tax IFTT', '2025-01-03 10:00:05', '-0,50', 2, 'Financial transaction tax'), sell, line('Commission', '2025-02-10 11:00:00', '-0,66', 3, 'Commission'))).toEqual([['buy', 500.5, 0.5], '', ['sell', 329.34, 0.66], '']);
    });
    it('con varias, la que nombra o la de su hora; si no, se pregunta', () => {
      const tax = (time: string, comment = 'Financial transaction tax') => line('Tax IFTT', `2025-01-03 ${time}`, '-0,50', 3, comment);
      expect(xtb(buy(11111), buy(22222, '12:00:00', 5), tax('13:00:00', 'Tax 22222'))).toEqual([['buy', 500, 0], ['buy', 250.5, 0.5], '']);
      expect(xtb(buy(11111), buy(22222, '12:00:00', 5), tax('10:00:00'))).toEqual([['buy', 500.5, 0.5], ['buy', 250, 0], '']);
      expect(xtb(buy(11111), buy(22222, '12:00:00', 5), tax('13:00:00'))[2]).toBe(ask('Tax IFTT'));
    });
    it('otro día, otro valor, a favor o de venta con solo una compra: se pregunta', () => {
      expect(xtb(buy(1), line('Tax IFTT', '2025-01-08 10:00:00', '-0,50', 2, 'Tax'))[1]).toBe(ask('Tax IFTT'));
      expect(xtb(buy(1), line('Tax IFTT', '2025-01-03 10:00:00', '-0,50', 2, 'Tax', 'BETA.DE'))[1]).toBe(ask('Tax IFTT'));
      expect(xtb(buy(1), line('Commission', '2025-01-03 10:00:00', '0,50', 2, 'Commission'))[1]).toBe(ask('Commission'));
      expect(xtb(buy(1), line('SEC fee', '2025-01-03 10:00:00', '-0,01', 2, 'SEC fee'))[1]).toBe(ask('SEC fee'));
    });
    it('la «SEC fee» del día siguiente va a la venta del día que dice', () => {
      expect(xtb(sell, line('SEC fee', '2025-02-11 15:00:00', '-0,01', 2, 'Sec Fee adj ACME.DE 20250210'))).toEqual([['sell', 329.99, 0.01], '']);
    });
    it('lo importado antes sin el coste se reconoce', () => {
      const old = read([HEAD, buy(1)].join('\n')).rows[0]!.operation!, now = read([HEAD, buy(1), line('Tax IFTT', '2025-01-03 10:00:00', '-0,50', 2, 'Tax')].join('\n')).rows[0]!;
      expect(sameOperations([now], { registered: [old], existing: [], incoming: [] }).has(now)).toBe(true);
    });
  });
  describe('el mismo ISIN en otra divisa (316)', () => {
    const existing = (currency: string, isin = 'IE00B3XXRP09'): Instrument[] => [{ ticker: 'VUSA', symbol: null, name: 'Vanguard S&P 500', sector: null, currency, isin, notes: null, kind: 'ETF' }];
    const csv = `Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Total,Currency (Total),Currency conversion fee,Currency (Currency conversion fee)
Market buy,2025-06-10 14:31:03,IE00B3XXRP09,VUSA,Vanguard,12,84.00,GBP,0.84,1201.75,EUR,1.75,EUR`;
    it('entra en la divisa guardada, con el cambio de su día y su comisión', () => {
      const r = read(csv, { existing: existing('EUR') });
      expect(r.instruments[0]).toMatchObject({ ticker: 'VUSA', currency: 'EUR' });
      expect(r.instruments[0]!.problem).toBeUndefined();
      expect(r.rows[0]!.operation).toMatchObject({ shares: 12, price: 100, amountEur: 1201.75, fees: 1.75, fxRate: 1 });
      expect(read(csv, { existing: existing('USD') }).rows[0]!.operation).toMatchObject({ price: 108.85, amountEur: 1201.75, fees: 1.9, fxRate: 1.0885 });
    });
    it('sin el cambio de ese día, falta y se puede reintentar', () => {
      expect(read(csv, { existing: existing('EUR'), fx: () => undefined }).rows[0]).toMatchObject({ errors: ['Falta el cambio a euros de ese día.'], missingFx: { currency: 'GBP', date: '2025-06-10' } });
    });
    it('con el mismo ticker y otro ISIN no se convierte', () => {
      expect(read(csv, { existing: existing('EUR', 'ES0113900J37') }).instruments[0]).toMatchObject({ currency: 'GBP', problem: expect.stringContaining('ISIN') as string });
    });
  });
  it('la compra de un valor que ya está en la cartera conserva su ticker', () => {
    const existing: Instrument[] = [{ ticker: 'AAPL', symbol: 'AAPL', name: 'Apple', sector: null, currency: 'USD', isin: 'US0378331005', notes: null, kind: 'EQUITY' }];
    expect(read(DEGIRO_EN, { existing }).rows[0]!.operation?.ticker).toBe('AAPL');
  });
  describe('DEGIRO, estado de cuenta: «1,200 … @1.234» (293)', () => {
    const HEAD = DEGIRO_ACCOUNT_EN.split('\n')[0]!;
    const line = (what: string, amount: string, balance = '0.00') => `14-03-2025,15:35,14-03-2025,ACME,ES0113900J37,"${what} EUR (ES0113900J37)",,EUR,"${amount}",EUR,"${balance}",a1b2`;
    const first = (...lines: string[]) => read([HEAD, ...lines].join('\n')).rows[0]!;
    it('con los importes con punto, 1.200 títulos a 1,234', () => {
      expect(first(line('Buy 1,200 Acme@1.234', '-1480.80')).operation).toMatchObject({ shares: 1200, price: 1.234, amountEur: 1480.8 });
    });
    it('con los importes con coma, 1,2 títulos a 1.234; y al revés, 1.200 a 1,234', () => {
      expect(first(line('Buy 1,200 Acme@1.234', '-1480,80', '0,00')).operation).toMatchObject({ shares: 1.2, price: 1234 });
      expect(first(line('Compra 1.200 Acme@1,234', '-1480,80', '0,00')).operation).toMatchObject({ shares: 1200, price: 1.234 });
    });
    it('manda lo que digan las demás órdenes, aunque los importes vayan de otra forma', () => {
      expect(first(line('Compra 1.200 Acme@1,234', '-1480.80'), line('Compra 10 Acme@33,9', '-339.00')).operation).toMatchObject({ shares: 1200, price: 1.234 });
    });
    it('si nada lo dice, duda', () => {
      expect(first(line('Buy 1,200 Acme@1.250', '-1500', '0'))).toMatchObject({ errors: [expect.any(String)], doubt: expect.stringContaining('dos formas') as string });
    });
    it('lo elegido a mano manda', () => {
      const csv = [HEAD, line('Buy 1,200 Acme@1.250', '-1500', '0')].join('\n');
      expect(read(csv, { options: { numberFormat: 'dot' } }).rows[0]!.operation).toMatchObject({ shares: 1200, price: 1.25 });
      expect(read(csv, { options: { numberFormat: 'comma' } }).rows[0]!.operation).toMatchObject({ shares: 1.2, price: 1250 });
    });
  });
  it('eToro con la cuenta en euros (305): en duda; un ingreso en euros cambiado a dólares, no', () => {
    const file = (deposit: string, amount: string) => ['Date,Type,Details,Amount,Units,Realized Equity Change,Realized Equity,Balance,Position ID,Asset type,NWA',
      `02/01/2025 09:00:00,Deposit,${deposit},"${amount}",-,"1,000.00","1,000.00","1,000.00",-,,0.00`,
      '03/01/2025 15:37:16,Open Position,ACME/USD,200.00,2,0.00,"1,000.00",800.00,2000000001,Stocks,0.00'].join('\n');
    const doubt = (deposit: string, amount = '1,000.00') => read(file(deposit, amount)).rows[1]!.doubt;
    expect(doubt('EUR')).toContain('dólares');
    expect(doubt('"1,000.00 EUR SEPA"')).toContain('dólares');
    expect(doubt('"920.00 EUR SEPA"')).toBeUndefined();
    expect(doubt('"1,000.00 USD BankTransfer"')).toBeUndefined();
    expect(doubt('USD')).toBeUndefined();
  });
  it('Revolut con la cuenta en libras (296): el cambio no es el del día y queda en duda; sin poder compararlo, también', () => {
    const csv = REVOLUT.split('\n').slice(0, 3).join('\n');
    expect(read(csv.replace('1.0665', '1.2751')).rows[1]).toMatchObject({ errors: [expect.any(String)], doubt: expect.stringContaining('puede no ser por 1 €') as string });
    expect(read(csv, { fx: () => undefined }).rows[1]).toMatchObject({ errors: [expect.any(String)], missingFx: { currency: 'USD', date: '2023-09-22' }, doubt: expect.stringContaining('No se ha podido comparar') as string });
    expect(read(csv).rows[1]!.doubt).toBeUndefined();
  });
  it('XTB nuevo: con las diez columnas se lee igual', () => {
    const ten = XTB_NEW.split('\n').map((l) => { const [type, ticker, name, time, ...rest] = l.split(';'); return [type, name, ticker, type === 'Type' ? 'Category' : '', time, ...rest, type === 'Type' ? 'Position ID' : ''].join(';'); }).join('\n');
    expect(saved(read(ten))).toEqual(saved(read(XTB_NEW)));
  });
  it('MyInvestor no dice si es compra o venta: sin elegirlo, nada entra', () => {
    expect(read(MYINVESTOR).rows.some((r) => r.operation)).toBe(false);
  });
});

describe('formatos conocidos, con operaciones al azar: lo que entra sin aviso está bien', () => {
  let seed = 20261224;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), pick = <T,>(all: readonly T[]) => all[int(0, all.length - 1)]!;
  const p2 = (n: number) => String(n).padStart(2, '0'), cent = (n: number) => Math.round(n * 100) / 100;
  interface Truth { sell: boolean; shares: number; price: number; fee: number; y: number; m: number; d: number; fx: number; isin: string; usd: boolean }
  const truth = (): Truth => { const usd = rnd() < 0.6; return { sell: rnd() < 0.4, shares: pick([int(1, 9), int(100, 2500), int(1000, 9000)]), price: cent(pick([rnd() * 9 + 1, rnd() * 900 + 20, int(1000, 4000)])), fee: pick([0, 1, 2, cent(rnd() * 30)]), y: int(2015, 2025), m: int(1, 12), d: int(1, 28), fx: usd ? 1.0885 : 1, isin: usd ? 'US0378331005' : 'IE00BK5BQT80', usd }; };
  const es = (n: number, d = 2) => n.toFixed(d).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.'), en = (n: number, d = 2) => n.toFixed(d).replace(/\B(?=(\d{3})+\.)/g, ',');
  const quote = (cells: (string | number)[]) => cells.map((c) => `"${c}"`).join(',');
  const gross = (t: Truth) => cent(t.shares * t.price);
  const WRITERS: Record<string, { head: string; line: (t: Truth) => string; onlyUsd?: boolean }> = {
    'DEGIRO con coma': { head: DEGIRO_ES.split('\n')[0]!, line: (t) => { const v = cent(gross(t) / t.fx), s = t.sell ? 1 : -1, c = t.usd ? 'USD' : 'EUR'; return quote([`${p2(t.d)}-${p2(t.m)}-${t.y}`, '10:00', 'X', t.isin, 'A', 'B', t.sell ? -t.shares : t.shares, es(t.price, 4), c, es(s * gross(t)), c, es(s * v), 'EUR', t.usd ? es(t.fx, 4) : '', t.fee ? es(-t.fee) : '', 'EUR', es(s * v - t.fee), 'EUR', 'abcd-1234']); } },
    'DEGIRO con punto': { head: DEGIRO_EN.split('\n')[0]!, line: (t) => { const v = cent(gross(t) / t.fx), s = t.sell ? 1 : -1, c = t.usd ? 'USD' : 'EUR'; return [`${p2(t.d)}-${p2(t.m)}-${t.y}`, '10:00', 'X', t.isin, 'A', 'B', t.sell ? -t.shares : t.shares, t.price.toFixed(4), c, (s * gross(t)).toFixed(2), c, (s * v).toFixed(2), 'EUR', t.usd ? t.fx.toFixed(4) : '', t.fee ? -t.fee : '', 'EUR', (s * v - t.fee).toFixed(2), 'EUR', 'abcd-1234'].join(','); } },
    Schwab: { onlyUsd: true, head: SCHWAB.split('\n')[0]!, line: (t) => quote([`${p2(t.m)}/${p2(t.d)}/${t.y}`, t.sell ? 'Sell' : 'Buy', 'AAPL', 'APPLE', en(t.shares).slice(0, -3), `$${en(t.price)}`, t.fee ? `$${en(t.fee)}` : '', `${t.sell ? '' : '-'}$${en(gross(t) + (t.sell ? -t.fee : t.fee))}`]) },
    'Trading 212': { head: T212.split('\n')[0]!, line: (t) => [t.sell ? 'Limit sell' : 'Market buy', `${t.y}-${p2(t.m)}-${p2(t.d)} 10:00:00`, t.isin, t.usd ? 'AAPL' : 'VWCE', 'X', '', 'id', t.shares.toFixed(10), t.price.toFixed(10), t.usd ? 'USD' : 'EUR', t.fx.toFixed(8), '', '', (cent(gross(t) / t.fx) + (t.sell ? -t.fee : t.fee)).toFixed(2), 'EUR', t.fee || '', 'EUR', '', ''].join(',') },
    'IBKR Flex': { head: FLEX.split('\n')[0]!, line: (t) => { const c = t.usd ? 'USD' : 'EUR'; return quote(['U1', c, 1 / t.fx, 'STK', t.usd ? 'AAPL' : 'VWCE', 'X', t.isin, '', `${t.y}${p2(t.m)}${p2(t.d)}`, t.sell ? -t.shares : t.shares, t.price, gross(t), 0, -cent(t.fee * t.fx), c, '', t.sell ? 'SELL' : 'BUY', 'O', 'EXECUTION']); } },
  };
  it.each(Object.entries(WRITERS))('%s', (_name, { head, line, onlyUsd }) => {
    let wrong = 0, entered = 0, all = 0;
    for (let k = 0; k < 60; k++) {
      const list = Array.from({ length: int(1, 12) }, truth).map((t) => onlyUsd ? { ...t, usd: true, fx: 1.0885, isin: 'US0378331005' } : t).filter((t) => cent(gross(t) / t.fx) > t.fee * 2);
      if (!list.length) continue;
      const result = read([head, ...list.map(line)].join('\n')), at = _name === 'IBKR Flex' || _name === 'Schwab';
      list.forEach((t, i) => {
        all++;
        const o: OperationData | undefined = result.rows[i]!.operation;
        if (!o) return;
        entered++;
        const fee = _name === 'Schwab' ? t.fee : cent(t.fee * t.fx), eur = at ? cent((gross(t) + (t.sell ? -fee : fee)) / t.fx) : cent(cent(gross(t) / t.fx) + (t.sell ? -t.fee : t.fee));
        if (o.type !== (t.sell ? 'sell' : 'buy') || o.shares !== t.shares || o.price !== t.price || o.date !== `${t.y}-${p2(t.m)}-${p2(t.d)}` || Math.abs(o.fees - fee) > 0.011 || Math.abs(o.amountEur - eur) > 0.011 || Math.abs(o.fxRate - t.fx) > 0.0001) wrong++;
      });
    }
    expect(wrong).toBe(0);
    // Y sin dudas de más: el formato es conocido.
    expect(entered / all).toBeGreaterThan(0.97);
  });
  it.each([['punto', en], ['coma', es]] as const)('DEGIRO, estado de cuenta con %s y miles', (_name, write) => {
    let wrong = 0, entered = 0, all = 0;
    for (let k = 0; k < 60; k++) {
      const list = Array.from({ length: int(1, 6) }, truth).map((t) => ({ ...t, price: pick([t.price, int(1000, 9999) / 1000]) }));
      const csv = [DEGIRO_ACCOUNT_EN.split('\n')[0]!, ...list.map((t, i) => quote([`${p2(t.d)}-${p2(t.m)}-${t.y}`, '10:00', '', 'X', 'IE00BK5BQT80', `${t.sell ? 'Sell' : 'Buy'} ${write(t.shares).slice(0, -3)} Acme@${write(t.price, 3)} EUR (IE00BK5BQT80)`, '', 'EUR', write((t.sell ? 1 : -1) * gross(t)), 'EUR', write(0), `order${i}`]))].join('\n');
      read(csv).rows.forEach((r, i) => { all++; const o = r.operation; if (o) { entered++; if (o.shares !== list[i]!.shares || o.price !== list[i]!.price) wrong++; } });
    }
    expect(wrong).toBe(0);
    expect(entered / all).toBeGreaterThan(0.97);
  });
  it('20.000 filas en un tiempo razonable', () => {
    const { head, line } = WRITERS['DEGIRO con coma']!, csv = [head, ...Array.from({ length: 20_000 }, () => line(truth()))].join('\n'), rows = parseCsv(csv);
    const start = performance.now();
    expect(read(rows).rows).toHaveLength(20_000);
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 60_000);
});

it('lo que un formato conocido usa no cambia lo que reconoce el camino general', () => {
  expect(detectImportColumns(parseCsv(DEGIRO_V2)[0]!)).toMatchObject({ date: 0, name: 2, isin: 3, shares: 6, price: 7 });
});

it('cada formato pone su bróker, escrito como ya esté en la cartera (R6-B)', () => {
  expect(new Set(IMPORT_FORMATS.map((f) => formatBroker(f, [null, 'ING'])))).toEqual(new Set(
    ['DEGIRO', 'Interactive Brokers', 'Trading 212', 'Trade Republic', 'Charles Schwab', 'Fidelity', 'XTB', 'eToro', 'Revolut', 'MyInvestor']));
  const t212 = IMPORT_FORMATS.find((f) => f.id === 'trading212')!;
  expect(formatBroker(t212, ['ING', null, 'trading212'])).toBe('trading212');
});
