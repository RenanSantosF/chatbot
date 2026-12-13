/** A mensagem do código de confirmação do Dinoo. */
export function textoDoCodigo(codigo: string): string {
  return `*${codigo}* é o seu código do Dinoo.\nNão passe para ninguém.`;
}

/**
 * Se a mensagem é um código do Dinoo. O WhatsApp devolve ao painel o que o
 * aparelho mandou (eco); o código não pode virar conversa à vista de quem
 * atende.
 */
export function ehCodigoDoDinoo(texto: string | null | undefined): boolean {
  return /^\*\d{4,8}\* é o seu código do Dinoo\./.test(texto ?? '');
}
