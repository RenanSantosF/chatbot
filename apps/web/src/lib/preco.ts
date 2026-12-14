/** "89", "89,90" — o formato que as páginas mostram depois do "R$". */
export function formatarPreco(centavos: number): string {
  const reais = Math.floor(centavos / 100);
  const resto = centavos % 100;
  return resto ? `${reais},${String(resto).padStart(2, "0")}` : String(reais);
}
