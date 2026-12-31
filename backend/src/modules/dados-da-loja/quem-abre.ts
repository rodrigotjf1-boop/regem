import { Permissoes, podeAcessar } from '../../auth/permissoes';

// QUE TELA MOSTRA CADA DADO DE PESSOA — uma tabela só (V74), lida pela folha ("quem vê") e pelo caso de vazamento ("o que o acesso de quem usava o
// aparelho alcançava"). As chaves são as que as rotas dessas telas pedem (`@RequirePerm`): o perfil sem a chave recebe 403 delas.

export type Assunto = 'clientes' | 'conversas' | 'equipe' | 'candidatos' | 'notas' | 'fotos' | 'negocio';
const ABRE: Record<Assunto, readonly (keyof Permissoes)[]> = {
  clientes: ['delivery', 'pedidos', 'pdv'],
  conversas: ['bot', 'delivery', 'pedidos'],
  equipe: ['cadastros', 'ponto_gerencial', 'admissoes'],
  candidatos: ['candidatos'],
  notas: ['fiscal'],
  fotos: ['ponto_gerencial', 'vistoria', 'desperdicio'],
  negocio: ['cadastros', 'financeiro'],
};

/** Este nível, com estas permissões, abre as telas do assunto? O presidente abre todas. */
export const abre = (assunto: Assunto, nivel: string | null, permissoes: Permissoes | null | undefined): boolean =>
  nivel === 'presidente' || ABRE[assunto].some((chave) => podeAcessar(permissoes, chave));
