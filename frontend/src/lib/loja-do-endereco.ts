import { getCategoria, getUnidadeAtual, setUnidadeAtual } from './api';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A loja que veio no endereço e o endereço sem ela. */
export function semALoja(caminho: string, busca: string): { loja: string | null; endereco: string } {
  const q = new URLSearchParams(busca);
  const loja = q.get('loja');
  q.delete('loja');
  const resto = q.toString();
  return { loja: loja && UUID.test(loja) ? loja : null, endereco: `${caminho}${resto ? `?${resto}` : ''}` };
}

/**
 * O aviso do Mister que é de uma loja traz `&loja=<id>`, e quem abre já chega nela. A loja em uso é a do seletor do topo, guardada neste
 * aparelho: trocá-la recarrega a página, como o seletor faz. Devolve `true` quando a página vai recarregar, e quem chamou para por ali.
 *
 * Só o presidente troca de loja: a dos outros perfis sai do servidor. O `loja` deixa o endereço ANTES de recarregar: a loja que não existe
 * mais volta à matriz pelo próprio seletor, e com o endereço antigo as duas trocas recarregariam a página sem parar.
 */
export function irParaALojaDoEndereco(): boolean {
  if (!new URLSearchParams(window.location.search).has('loja')) return false;
  const { loja, endereco } = semALoja(window.location.pathname, window.location.search);
  window.history.replaceState(null, '', endereco);
  if (!loja || getCategoria() !== 'presidente' || getUnidadeAtual() === loja) return false;
  setUnidadeAtual(loja);
  window.location.reload();
  return true;
}
