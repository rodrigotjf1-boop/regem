import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { getMetadataStorage } from 'class-validator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { contasConferidasLigada, exigirContaConferida, RECUSAS_DA_CONTA } from '../../common/contas-conferidas';
import { alcanca, arquivosDe, curto, FALA_COM_A_REDE, ler, QUEM_MOVE_DINHEIRO, rotasDe, SRC } from '../../common/o-que-carrega.teste-spec';
import { ACOES, ACOES_DO_MISTER, sigaDaAcao } from '../mister/mister-acoes';
import { FERRAMENTAS } from '../mister/mister-agente.regras';
import { apresentacaoDasContas, PROCEDIMENTO_DA_BAIXA, PROCEDIMENTO_DE_LANCAR, PROCEDIMENTO_DE_LIBERAR } from '../mister/mister-contas';
import { MisterDocumentosService } from '../mister/mister-documentos.service';
import { MisterNotasService } from '../mister/mister-notas.service';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { TAREFAS_ABERTAS } from '../mister/mapa/tarefas-abertas';
import { ContasAPagarController } from './contas-a-pagar.controller';
import { ContasPeloMisterService } from './contas-pelo-mister.service';
import { BaixaComPinDto, BaixaPeloExtratoDto } from './dto/contas-a-pagar.dto';
import { FornecedorRecebeController } from './fornecedor-recebe.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "NENHUM AGENTE TEM FERRAMENTA DE PAGAR" (portão da AG8; protótipo `mockups/regem-contas-a-pagar.html`, "nenhum botão paga"). O Regem
// confere, segura, lança e REGISTRA o pagamento que a pessoa já fez no banco; mandar dinheiro, nunca. Este teste guarda isso por quatro
// lados, sem subir o app: as rotas (lista fechada, cada uma com o que faz), os arquivos (nenhum provedor de pagamento alcançado, nenhuma
// chamada de rede), o Mister (ferramentas e ações desta área) e os caminhos antigos do Financeiro. Rota, ação ou ferramenta nova reprova
// aqui até alguém escrever o que ela faz.

/** O que a rota faz. Não existe a opção "paga": se um dia precisar, a decisão é do dono, e não deste arquivo. */
type Efeito = 'lê' | 'ajusta um cadastro' | 'lança na lista' | 'tira da lista' | 'anota que a pessoa já pagou' | 'registra um pagamento já feito' | 'desfaz um registro' | 'avisa o presidente';
type Rota = { rota: string; efeito: Efeito; quem: 'presidente' | 'presidente e gerente' | 'gerente' };

const ROTAS: Rota[] = [
  { rota: 'GET /contas-a-pagar', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'GET /contas-a-pagar/primeiro', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'GET /contas-a-pagar/nao-chegaram', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'GET /contas-a-pagar/pin', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'GET /contas-a-pagar/:id', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'POST /contas-a-pagar/:id/abrir-foto', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'POST /contas-a-pagar/:id/avisar-presidente', efeito: 'avisa o presidente', quem: 'gerente' },
  { rota: 'GET /contas-a-pagar/quem-cobra', efeito: 'lê', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/quem-cobra', efeito: 'ajusta um cadastro', quem: 'presidente' },
  { rota: 'PUT /contas-a-pagar/quem-cobra/:id', efeito: 'ajusta um cadastro', quem: 'presidente' },
  { rota: 'GET /contas-a-pagar/de-todo-mes', efeito: 'lê', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/de-todo-mes', efeito: 'ajusta um cadastro', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/de-todo-mes/:id/nao-vem-mais', efeito: 'ajusta um cadastro', quem: 'presidente e gerente' },
  { rota: 'POST /contas-a-pagar/lancar-a-mao', efeito: 'lança na lista', quem: 'presidente e gerente' },
  { rota: 'POST /contas-a-pagar/:id/lancar', efeito: 'lança na lista', quem: 'presidente e gerente' },
  { rota: 'POST /contas-a-pagar/:id/liberar', efeito: 'lança na lista', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/:id/descartar', efeito: 'tira da lista', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/:id/desfazer-lancamento', efeito: 'tira da lista', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/:id/ja-paguei', efeito: 'anota que a pessoa já pagou', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/:id/desfazer-ja-paguei', efeito: 'desfaz um registro', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/:id/baixa-pelo-extrato', efeito: 'registra um pagamento já feito', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/:id/baixa-com-pin', efeito: 'registra um pagamento já feito', quem: 'presidente' },
  { rota: 'POST /contas-a-pagar/:id/desfazer-baixa', efeito: 'desfaz um registro', quem: 'presidente' },
  { rota: 'GET /fornecedores/recebe/pin', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'GET /fornecedores/:id/recebe', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'PUT /fornecedores/:id/recebe', efeito: 'ajusta um cadastro', quem: 'presidente' },
  { rota: 'PUT /fornecedores/:id/contato', efeito: 'ajusta um cadastro', quem: 'presidente e gerente' },
  { rota: 'POST /fornecedores/:id/avisar-presidente', efeito: 'avisa o presidente', quem: 'gerente' },
];

const CONTROLADORES = [ContasAPagarController, FornecedorRecebeController];
const NOSSOS = arquivosDe(__dirname);

describe('nada aqui paga (portão da AG8)', () => {
  const antes = process.env.CONTAS_CONFERIDAS;
  afterEach(() => {
    if (antes === undefined) delete process.env.CONTAS_CONFERIDAS;
    else process.env.CONTAS_CONFERIDAS = antes;
  });

  describe('as rotas', () => {
    it('são estas, cada uma com o que faz e quem pode', () => {
      const deVerdade = [...rotasDe(CONTROLADORES)].map(([rota, papeis]) => ({ rota, quem: papeis.join(' e ') }));
      const daLista = ROTAS.map(({ rota, quem }) => ({ rota, quem }));
      const porRota = (a: { rota: string }, b: { rota: string }) => (a.rota < b.rota ? -1 : 1);
      expect(deVerdade.sort(porRota)).toEqual(daLista.sort(porRota));
    });

    it('nenhum endereço fala em pagar, transferir ou mandar Pix', () => {
      const suspeitas = [...rotasDe(CONTROLADORES).keys()].filter((r) => /paga(r|mento)?(\/|$)|transfer|pix|remessa|ted\b|doc\b/i.test(r.replace('/contas-a-pagar', '')));
      expect(suspeitas).toEqual([]);
    });

    it('só na nuvem, com a sessão, o papel e a permissão conferidos em toda rota', () => {
      const permissao = new Map<unknown, string>([
        [ContasAPagarController, 'financeiro'],
        [FornecedorRecebeController, 'cadastros'],
      ]);
      for (const cls of CONTROLADORES) {
        expect(Reflect.getMetadata(CLOUD_ONLY, cls)).toBe(true);
        expect(Reflect.getMetadata(GUARDS_METADATA, cls)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
        expect(Reflect.getMetadata(ROLES_KEY, cls)).toEqual(['presidente', 'gerente']);
        expect(Reflect.getMetadata(REQUIRE_PERM, cls)).toMatchObject({ modulo: permissao.get(cls) });
        // Nenhum método afrouxa a permissão da classe.
        const metodos = Object.getOwnPropertyNames(cls.prototype).filter((nome) => nome !== 'constructor'); // o construtor é a própria classe
        for (const nome of metodos) expect([nome, Reflect.getMetadata(REQUIRE_PERM, (cls.prototype as any)[nome])]).toEqual([nome, undefined]);
      }
    });

    it('a baixa não recebe para quem nem quanto mandar: só o dia, a prova e o PIN', () => {
      const campos = (Classe: new () => object) => [...new Set(getMetadataStorage().getTargetValidationMetadatas(Classe, '', true, false).map((m) => m.propertyName))].sort();
      expect(campos(BaixaComPinDto)).toEqual(['chave', 'comprovanteRef', 'pagoEm', 'pin', 'versao']);
      expect(campos(BaixaPeloExtratoDto)).toEqual(['linhaId', 'versao']);
    });
  });

  describe('os arquivos', () => {
    it('os provedores de pagamento continuam onde este teste procura', () => {
      expect(QUEM_MOVE_DINHEIRO.filter((a) => !existsSync(join(SRC, a)))).toEqual([]);
      // A régua enxerga: o provedor que cobra o Pix fala mesmo com a rede.
      expect(FALA_COM_A_REDE.test(ler(join(SRC, 'common/mercadopago.ts')).texto)).toBe(true);
      expect(alcanca(join(SRC, 'modules/cardapio/devolucao-pix.service.ts')).has(join(SRC, 'common/mercadopago.ts'))).toBe(true);
    });

    it('nada que o módulo carrega move dinheiro', () => {
      const alcancados = alcanca(join(__dirname, 'contas-a-pagar.module.ts'));
      expect(alcancados.size).toBeGreaterThan(50); // a varredura andou de verdade
      expect(QUEM_MOVE_DINHEIRO.filter((a) => alcancados.has(join(SRC, a))).map((a) => alcancados.get(join(SRC, a)))).toEqual([]);
    });

    it('nenhum arquivo desta pasta fala com a rede, nem carrega direto quem fala', () => {
      expect(NOSSOS.length).toBeGreaterThan(15);
      const falam = NOSSOS.filter((a) => FALA_COM_A_REDE.test(ler(a).texto)).map(curto);
      const carregam = NOSSOS.flatMap((a) => ler(a).imports.filter((b) => FALA_COM_A_REDE.test(ler(b).texto)).map((b) => `${curto(a)} → ${curto(b)}`));
      expect({ falam, carregam }).toEqual({ falam: [], carregam: [] });
    });

    it('o caixa só recebe a baixa pelo Financeiro: nenhum arquivo daqui grava nele nem no título à mão', () => {
      const gravam = NOSSOS.filter((a) => /insert\s+into\s+(lancamento_caixa|titulo_financeiro)|update\s+lancamento_caixa|delete\s+from|set\s+status\s*=\s*'pago'/i.test(ler(a).texto)).map(curto);
      expect(gravam).toEqual([]);
    });

    it('as portas que recebem o PIN já conferido são só do Mister, que o confere na proposta: nenhuma rota chega a elas', () => {
      const PORTA_SEM_PIN = /\.(lancarAMao|lancar|liberar|baixa)ComOPinConferido\s*\(/;
      expect(arquivosDe(join(SRC, 'modules')).filter((a) => PORTA_SEM_PIN.test(ler(a).texto)).map(curto).sort()).toEqual([
        'modules/mister/mister-agenda.service.ts', // a guia do contador pela conversa: a porta dela é a da agenda, com o PIN na proposta
        'modules/mister/mister-contas.service.ts',
      ]);
    });
  });

  describe('o Mister', () => {
    it('no mapa do Regem, esta área é da tela: o Mister não faz nada por estas rotas (as contas têm as ferramentas delas)', () => {
      const daArea = MAPA_DO_REGEM.filter((f) => / \/api\/v1\/(contas-a-pagar(\/|$)|fornecedores\/(\{id\}\/(recebe|contato|avisar-presidente)|recebe\/pin)$)/.test(f.rota));
      expect(daArea.map((f) => f.rota.replace('/api/v1', '').replace(/\{id\}/g, ':id')).sort()).toEqual(ROTAS.map((r) => r.rota).sort());
      expect(daArea.filter((f) => f.marca !== 'tela').map((f) => [f.rota, f.marca])).toEqual([
        ['GET /api/v1/contas-a-pagar/pin', 'interna'],
        ['GET /api/v1/fornecedores/recebe/pin', 'interna'],
      ]);
      expect(TAREFAS_ABERTAS.filter((t) => daArea.some((f) => f.rota === t.rota))).toEqual([]);
      // A frase que ele lê ao procurar também não promete pagar.
      expect(daArea.filter((f) => /\b(pagar um|paga o|fazer o pagamento|transferir|mandar o pix)\b/i.test(f.frase))).toEqual([]);
    });

    it('as ferramentas que falam de conta, boleto ou fornecedor são estas, e nenhuma paga', () => {
      const nomes = FERRAMENTAS.map((f) => String(f.name));
      expect(nomes.filter((n) => /^conta|_conta|boleto|pix|fornecedor|titulo|documento|repasse|extrato|cobranca/.test(n)).sort()).toEqual([
        'compras_e_fornecedores', // só lê: o pedido pronto, o preço, a cotação, o que chegou diferente e como o fornecedor entrega
        'conferir_cobranca', // compara quem recebe com o cadastro
        'conta_do_fornecedor_mudou', // avisa o presidente; não muda nada
        'contas_a_pagar_e_receber',
        'corrigir_documento',
        'documento_em_andamento',
        'golpe_na_cobranca', // diz como pedir a devolução; quem pede é a pessoa, no banco
        'mensagem_ao_fornecedor', // escreve a mensagem e a mostra; quem manda é a pessoa, digitando "enviar" e o número
        'pacote_do_contador', // só lê: o que está pronto, o que falta e quem recebeu; mandar os papéis ao escritório pede o PIN
      ]);
      expect(nomes.filter((n) => /paga(?!r_e_receber)|transfer|pix|remessa/.test(n))).toEqual([]);
    });

    it('as propostas das contas são três, e a página do PIN diz que nada é pago', () => {
      const propostas = [PROCEDIMENTO_DE_LANCAR, PROCEDIMENTO_DE_LIBERAR, PROCEDIMENTO_DA_BAIXA];
      expect(propostas).toEqual(['conta_lancar', 'conta_liberar', 'conta_baixa']);
      for (const p of propostas) expect([p, apresentacaoDasContas(p, {}).detalhe]).toEqual([p, expect.stringMatching(/Nada é pago/)]);
    });

    it('as ações do Financeiro são estas; "marcar uma conta como paga" só registra', () => {
      expect(ACOES_DO_MISTER.filter((a) => ACOES[a].permissao === 'financeiro').sort()).toEqual([
        'anotar_retirada', // diz o que foi um dinheiro que já saiu do banco; não tira nem devolve
        'classificar_banco', // diz de que é uma linha do extrato
        'informar_custo_campanha', // guarda um número que a pessoa disse
        'informar_folha',
        'informar_saldo',
        'lancar_conta', // entra na lista (com a chave ligada, passa pela conferência de quem recebe)
        'pagar_conta', // registra a baixa de um pagamento já feito (com a chave ligada, só o presidente)
      ]);
      expect(sigaDaAcao('pagar_conta')).toContain('O Regem só registra a baixa: nunca diga que pagou, transferiu ou fez Pix');
    });
  });

  describe('os caminhos antigos', () => {
    const recusa = (tipo: string | undefined, o: any, qual: keyof typeof RECUSAS_DA_CONTA) => {
      try {
        exigirContaConferida(tipo, o, qual);
        return 'passou';
      } catch (e: any) {
        return [e.getStatus(), e.getResponse().code, e.getResponse().message];
      }
    };

    it('de fábrica a conferência está desligada, e só o "1" liga', () => {
      for (const valor of [undefined, '', '0', 'true', 'sim', ' 1']) {
        if (valor === undefined) delete process.env.CONTAS_CONFERIDAS;
        else process.env.CONTAS_CONFERIDAS = valor;
        expect([valor, contasConferidasLigada()]).toEqual([valor, false]);
        expect(recusa('pagar', undefined, 'baixar')).toBe('passou');
      }
      process.env.CONTAS_CONFERIDAS = '1';
      expect(contasConferidasLigada()).toBe(true);
    });

    it('ligada, o Financeiro só lança, muda, baixa e desfaz a conta a pagar que veio pela conferência; a conta a receber segue como sempre', () => {
      process.env.CONTAS_CONFERIDAS = '1';
      for (const qual of ['lancar', 'mudar', 'baixar', 'desfazer'] as const) {
        const { code, message } = RECUSAS_DA_CONTA[qual];
        expect(recusa('pagar', undefined, qual)).toEqual([409, code, message]);
        expect(recusa(undefined, undefined, qual)).toEqual([409, code, message]); // sem o tipo, a conta é a pagar
        expect(recusa('pagar', {}, qual)).toEqual([409, code, message]);
        expect(recusa('pagar', { conferida: true }, qual)).toBe('passou');
        expect(recusa('receber', undefined, qual)).toBe('passou');
      }
    });

    it('no servidor da loja a conferência não existe, mesmo com a chave escrita lá', () => {
      const era = process.env.EDGE_MODE;
      process.env.CONTAS_CONFERIDAS = '1';
      process.env.EDGE_MODE = 'true';
      try {
        expect(contasConferidasLigada()).toBe(false);
        expect(recusa('pagar', undefined, 'baixar')).toBe('passou');
      } finally {
        if (era === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = era;
      }
    });
  });

  // ERR-625: num `import` em círculo, o tipo chega indefinido ao construtor; com `@Optional()` o serviço não vem, e nada avisa.
  describe('o Mister recebe o serviço das contas', () => {
    it('as contas não carregam o Mister de volta', () => {
      const doMister = [...alcanca(join(__dirname, 'contas-pelo-mister.service.ts')).keys()].map(curto).filter((a) => a.startsWith('modules/mister/'));
      expect(doMister).toEqual([]);
    });

    it('o tipo chega inteiro ao construtor dos dois serviços, no último lugar', () => {
      for (const Servico of [MisterDocumentosService, MisterNotasService])
        expect([Servico.name, (Reflect.getMetadata('design:paramtypes', Servico) as unknown[]).at(-1)]).toEqual([Servico.name, ContasPeloMisterService]);
    });
  });
});
