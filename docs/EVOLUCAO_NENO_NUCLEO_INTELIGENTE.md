# Evolução do Neno — núcleo inteligente local

## Entrega desta mudança

Esta alteração acrescenta descoberta dos modelos já instalados no Ollama, roteamento por tipo de tarefa e benchmark técnico explícito. Não baixa modelos, não ativa APIs pagas e não altera o modelo padrão do chat existente.

## Roteamento disponível

O módulo `guilherme_ai.model_router` suporta `chat`, `reasoning`, `coding`, `research`, `classification` e `embeddings`.

- Tarefas rápidas favorecem o modelo instalado mais leve.
- Raciocínio, código e pesquisa favorecem o modelo de maior porte dentro do orçamento configurado.
- Preferências podem ser definidas por `NENO_MODEL_CHAT`, `NENO_MODEL_REASONING`, `NENO_MODEL_CODING`, `NENO_MODEL_RESEARCH`, `NENO_MODEL_FAST` e `GUILHERME_AI_EMBED_MODEL`.
- `NENO_MODEL_MAX_GB` define o teto estimado de tamanho em disco, com padrão conservador de 7 GB.
- Sem descoberta de modelos, o roteador retorna o fallback configurado.

O tamanho do arquivo do modelo é apenas uma aproximação de consumo. Contexto, KV cache, quantização, runtime e memória concorrente também afetam RAM/VRAM. O roteador não promete que um modelo caberá na memória física.

## Benchmark

`guilherme_ai.model_evaluation.benchmark_model` executa três casos curtos e mede latência e tokens/s quando o Ollama fornece esses dados. A avaliação não certifica precisão factual, qualidade teológica, segurança ou superioridade geral. O benchmark é opt-in para evitar carga inesperada no computador.

## Próximas integrações necessárias

A descoberta e os contratos de roteamento estão isolados e cobertos por testes. A integração completa ao fluxo de chat/agent exige associar cada requisição a uma categoria de tarefa, expor escolha e telemetria na interface e permitir cancelamento de inferência. Isso deve ser feito sem trocar silenciosamente o modelo escolhido pelo usuário.

## Princípios

- Local primeiro; sem download automático.
- Nenhum serviço pago sem autorização explícita.
- Limites conservadores e configuração explícita.
- Não confundir benchmark de velocidade com avaliação de qualidade.
- Ações sensíveis continuam exigindo confirmação e auditoria.
