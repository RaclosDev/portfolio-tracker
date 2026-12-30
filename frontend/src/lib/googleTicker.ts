/** Bolsas de Google Finance (google.com/googlefinance/disclaimer) y su sufijo en Yahoo. «TSE» es Toronto; Tokio, «TYO». */
const MARKETS = 'NASDAQ NYSE NYSEARCA NYSEAMERICAN OTCMKTS BME.MC EPA.PA AMS.AS EBR.BR ELI.LS ETR.DE FRA.F BIT.MI LON.L SWX.SW VTX.SW VIE.VI '
  + 'STO.ST HEL.HE CPH.CO ICE.IC TAL.TL RSE.RG VSE.VS WSE.WA IST.IS TSE.TO TSX.TO TSXV.V CNSX.CN BVMF.SA BMV.MX BCBA.BA '
  + 'HKG.HK TYO.T KRX.KS KOSDAQ.KQ SHA.SS SHE.SZ TPE.TW SGX.SI KLSE.KL IDX.JK BKK.BK BOM.BO NSE.NS ASX.AX NZE.NZ JSE.JO TADAWUL.SR TLV.TA';

/** El sufijo de Yahoo de una bolsa de Google Finance ('' en EE. UU.); undefined si no es ninguna. */
export const googleMarket = (code: string): string | undefined => {
  const found = MARKETS.split(' ').find((m) => m.split('.')[0] === code);
  return found?.slice(code.length);
};

/** Un ticker como lo escribe Google Finance («BME:SAN», «NYSE:BRK.B») → el de Yahoo («SAN.MC», «BRK-B»). Lo demás («FT:…», «XETRA:…»), igual. */
export function fromGoogle(typed: string): string {
  const [, market = '', ticker = ''] = /^([a-z]+):\s*([a-z\d][a-z\d.-]*)$/i.exec(typed.trim()) ?? [];
  const suffix = googleMarket(market.toUpperCase());
  // El punto separa la clase de acción, que en Yahoo va con guion; el del final sobra («LON:RR.»).
  return suffix == null || !ticker ? typed : ticker.toUpperCase().replace(/\.$/, '').replaceAll('.', '-') + suffix;
}
