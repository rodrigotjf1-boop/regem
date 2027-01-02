import type { Permissoes } from './permissoes';

// Contexto do usuário autenticado, extraído do JWT em cada request.
export interface AuthUser {
  colaboradorId: string;
  tenantId: string;
  categoria: string; // 'presidente' | 'gerente' | 'supervisao' | 'execucao' (= perfil.nivel)
  // Escopo (RBAC): supervisor é restrito ao seu setor; usuário com unidade é restrito a ela.
  setorId?: string | null;
  unidadeId?: string | null;
  // RBAC configurável: pacote de permissões do perfil de acesso associado.
  permissoes?: Permissoes;
  // Exibição (menu inferior): nome do responsável + rótulo da função.
  nome?: string | null;
  funcaoNome?: string | null;
  // App "Regem Atendimento" (mig 353): o celular pareado em que a pessoa entrou com o PIN. Só existe nessa sessão — e
  // ela só vale com esse celular (o JwtAuthGuard confere o `X-Terminal-Id`).
  aparelhoId?: string | null;
  // Aplicativo do Mister (mig 674): o celular em que a pessoa entrou pelo código do WhatsApp. Só existe nessa sessão, que só
  // serve às rotas do aplicativo (`sessao-do-app-do-mister.ts`).
  celularDoMister?: string | null;
  // Sessão de suporte (F9): presente só quando categoria='suporte' (técnico da distribuição).
  suporte?: { sessaoId: string; tecnicoId: string; nome?: string | null };
  // Mister, versão 10, C3: a leitura que o Mister fez pela pessoa, com o bilhete de uma chamada (`bilhete-do-mister.ts`).
  origem?: 'mister';
}
