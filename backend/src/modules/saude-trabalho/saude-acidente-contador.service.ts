import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { PacoteAvulsoService, type PapelMandado, type PapelNovo } from '../pacote-contador/pacote-avulso.service';
import type { CasoLido } from './acidentes.leitura';
import { tituloParaOContador } from './contas-do-acidente';
import { MandarAoContadorDto, NumeroDaComunicacaoDto } from './dto/acidente.dto';
import { minuscula, nomes } from './frases-da-saude';
import { conferirDia } from './gravacao-na-pessoa';
import { exigirQueCaiba } from './saude-acidentes.service';
import { exigirNaLista, SaudeCasoService, type AnotadoNoCaso } from './saude-caso.service';
import { SaudePinService } from './saude-pin.service';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, naoAchei, quemFaz, UUID } from './saude-trabalho.comum';

// O ACIDENTE E O CONTADOR: quem comunica ao governo é ele. O Regem leva o texto que a pessoa conferiu, com o PIN dela, pela página do
// escritório (`PacoteAvulsoService`), e cobra o número. Nunca envia nada ao governo, e nada aqui diz "comunicado" sem o número.

/** O texto sem os nomes do cadastro: o da loja e o da função não são o que alguém escreveu sobre a pessoa. */
function semOsNomes(texto: string, x: CasoLido): string {
  const doCadastro = [x.pessoa.nome, x.loja.nome, x.pessoa.funcao].flatMap((n) => (n ? [n, minuscula(n)] : []));
  return doCadastro.reduce((t, n) => t.split(n).join(' '), texto);
}

/** O que aconteceu com os papéis deste toque: "mandado" só com a entrega registrada (V142). */
export function comoFoiOEnvio(papeis: readonly Pick<PapelMandado, 'nome' | 'situacao' | 'frase'>[]): Pick<AnotadoNoCaso, 'feito' | 'pendente'> {
  const quem = (chegou: boolean): string => nomes(papeis.filter((p) => (p.situacao === 'mandado') === chegou).map((p) => p.nome));
  const falta = papeis.find((p) => p.situacao === 'nao_saiu') ?? papeis.find((p) => p.situacao === 'saindo');
  if (!falta) return { feito: 'Mandado ao contador. Conto o prazo até o número voltar.', pendente: false };
  const frase = falta.frase ?? 'O e-mail ainda não saiu.';
  return { feito: quem(true) ? `Mandado para ${quem(true)}. Falta ${quem(false)}: ${minuscula(frase)}` : frase, pendente: true };
}

@Injectable()
export class SaudeAcidenteContadorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly casos: SaudeCasoService,
    private readonly avulso: PacoteAvulsoService,
    private readonly pin: SaudePinService,
  ) {}

  /** O texto, conferido por quem manda, com o PIN. O prazo não espera a ficha ficar completa: o que falta vai como "não sei". */
  async mandar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(MandarAoContadorDto, corpo);
    const { tenantId } = u;
    const papel = (x: CasoLido): PapelNovo => ({
      que: 'acidente', deId: x.id, titulo: tituloParaOContador(x.prazos.comunicar), texto: d.texto, ate: x.prazos.comunicar, pessoas: d.pessoas.map((p) => p.toLowerCase()), chave: d.pedido,
    });
    const { ids, repetido } = await this.casos.comVersao(u, unidade, id, agora, async (): Promise<{ ids: string[]; repetido: boolean }> => {
      const { x: lido } = await this.casos.ler(this.db, u, unidade, id, agora);
      // O toque que a rede repetiu não gasta outra vez o PIN, e o que não pode ser não chega a pedi-lo.
      const ja = await this.avulso.jaFoi(this.db, tenantId, papel(lido));
      if (ja) return { ids: ja, repetido: true };
      this.conferir(lido, d);
      const { impede } = await this.avulso.paraQuem(tenantId, 'acidente');
      if (impede) throw conflito(impede.frase, impede.code);
      await this.pin.conferir(u, 'acidente', d.pin);
      return this.casos.naVez(u, unidade, id, agora, async (tx, x): Promise<{ ids: string[]; repetido: boolean; levar?: string[] }> => {
        const foi = await this.avulso.jaFoi(tx, tenantId, papel(x));
        if (foi) return { ids: foi, repetido: true };
        this.conferir(x, d);
        const saiu = await this.avulso.mandar(tx, tenantId, quemFaz(u), papel(x));
        await anotar(this.auditoria, tx, u, 'acidente_mandado', { ate: x.prazos.comunicar }, { unidadeId: x.loja.id, soPresidente: true });
        return { ids: saiu.ids, repetido: false, levar: saiu.recados };
      });
    });
    const { x } = await this.casos.ler(this.db, u, unidade, id, agora);
    return { ...comoFoiOEnvio(x.papeis.filter((p) => ids.includes(p.id))), repetido, caso: await this.casos.comoFicou(u, unidade, id, agora) };
  }

  private conferir(x: CasoLido, d: MandarAoContadorDto): void {
    exigirNaLista(x);
    if (x.caso.numero) throw conflito('Este acidente já foi comunicado. Não há o que mandar.', 'JA_COMUNICADO');
    this.casos.conferirVersao(x, d.versao);
    exigirQueCaiba({ texto: semOsNomes(d.texto, x) });
  }

  /** A cópia do que foi, como o contador recebeu. */
  async papel(u: AuthUser, unidade: string | null, id: string, papel: string, agora = new Date()): Promise<{ titulo: string; texto: string }> {
    exigirDisponivel();
    const { x } = await this.casos.ler(this.db, u, unidade, id, agora);
    const foi = UUID.test(papel) ? await this.avulso.oQueFoi(this.db, u.tenantId, 'acidente', x.id, papel) : null;
    if (!foi) throw naoAchei('Esta cópia não está mais aqui. Abra de novo.', 'PAPEL_NAO_ENCONTRADO');
    return { titulo: foi.titulo, texto: foi.texto };
  }

  /** O número da comunicação, como o contador devolveu. É ele que fecha o caso. */
  async numero(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(NumeroDaComunicacaoDto, corpo);
    return this.casos.noCaso(u, unidade, id, agora, async (tx, x) => {
      const c = x.caso;
      if (c.numero === d.numero && c.numeroEm === d.dia) return { feito: 'Já estava anotado.', repetido: true };
      this.casos.conferirVersao(x, d.versao);
      conferirDia(d.dia, { de: c.dia, ate: x.loja.hoje });
      const [outro] = linhas(
        await tx.execute(sql`
          select 1 from sst_acidente where tenant_id = ${u.tenantId}::uuid and id <> ${x.id}::uuid and desfeito_em is null
             and lower(regexp_replace(numero, '[^[:alnum:]]', '', 'g')) = lower(regexp_replace(${d.numero}, '[^[:alnum:]]', '', 'g')) limit 1`),
      );
      if (outro) throw conflito('Este número já está em outro caso da empresa. Confira com o contador.', 'NUMERO_DE_OUTRO_CASO');
      const quem = quemFaz(u);
      await tx.execute(sql`
        update sst_acidente set numero = ${d.numero}, comunicado_em = ${d.dia}::date, numero_em = clock_timestamp(), numero_por = ${quem.id}::uuid, numero_por_nome = ${quem.nome}
         where id = ${x.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'acidente_numero', { dia: d.dia, corrigido: c.numero !== null }, { unidadeId: x.loja.id, soPresidente: true });
      return { feito: c.numero ? 'Número corrigido. As cópias já usam o novo.' : 'Guardado. As cópias estão prontas.' };
    });
  }

  /** "Anotei errado": sem o número, o caso volta a pedir a comunicação. */
  async desfazerNumero(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    return this.casos.noCaso(u, unidade, id, agora, async (tx, x) => {
      if (!x.caso.numero) return { feito: 'O caso já estava sem o número.', repetido: true };
      await tx.execute(sql`
        update sst_acidente set numero = null, comunicado_em = null, numero_em = null, numero_por = null, numero_por_nome = null where id = ${x.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'acidente_numero_tirado', {}, { unidadeId: x.loja.id, soPresidente: true });
      return { feito: 'O número saiu. O caso volta a contar o prazo.' };
    });
  }
}
