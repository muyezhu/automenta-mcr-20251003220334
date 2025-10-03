const StrategyExecutor = require('../src/strategyExecutor');

describe('StrategyExecutor conditional routing and logical form conversion', () => {
  const buildStrategy = () => ({
    id: 'Test-Conditional-LF',
    name: 'Test Conditional LF Strategy',
    result_variable: 'prolog_clauses',
    nodes: [
      {
        id: 'initial_llm',
        type: 'LLM_Call',
        prompt_text: { user: 'generate logical form' },
        model: '{{llm_model_id}}',
        output_variable: 'lf_json_string',
      },
      {
        id: 'parse_initial',
        type: 'Parse_JSON',
        input_variable: 'lf_json_string',
        output_variable: 'lf_json_object',
      },
      {
        id: 'route',
        type: 'Conditional_Router',
        input_variable: 'lf_json_object',
        branches: [
          {
            condition: 'property_exists',
            property: 'error',
            target: 'retry_llm',
            set_variables: [
              { name: 'lf_error_message', source: 'property', path: 'error' },
            ],
          },
          {
            condition: 'default',
            target: 'convert_direct',
          },
        ],
      },
      {
        id: 'convert_direct',
        type: 'LF_To_Prolog',
        input_variable: 'lf_json_object',
        output_variable: 'prolog_clauses',
      },
      {
        id: 'retry_llm',
        type: 'LLM_Call',
        prompt_text: { user: 'retry logical form' },
        model: '{{llm_model_id}}',
        output_variable: 'lf_retry_json_string',
      },
      {
        id: 'retry_parse',
        type: 'Parse_JSON',
        input_variable: 'lf_retry_json_string',
        output_variable: 'lf_retry_json_object',
      },
      {
        id: 'retry_convert',
        type: 'LF_To_Prolog',
        input_variable: 'lf_retry_json_object',
        output_variable: 'prolog_clauses',
      },
    ],
    edges: [
      { from: 'initial_llm', to: 'parse_initial' },
      { from: 'parse_initial', to: 'route' },
      { from: 'route', to: 'convert_direct' },
      { from: 'route', to: 'retry_llm' },
      { from: 'retry_llm', to: 'retry_parse' },
      { from: 'retry_parse', to: 'retry_convert' },
    ],
  });

  const buildServices = (llmImplementation) => ({
    llmProvider: {
      generate: llmImplementation,
    },
    reasonerService: {
      executeQuery: jest.fn(),
    },
  });

  const initialContext = {
    naturalLanguageText: 'Example input',
    llm_model_id: 'test-model',
  };

  test('routes to retry branch when error property is present', async () => {
    const strategy = buildStrategy();
    const fixedLf = [
      {
        type: 'fact',
        predicate: 'fixed',
        args: [{ type: 'atom', value: 'ok' }],
      },
    ];

    const llmGenerate = jest
      .fn()
      .mockResolvedValueOnce({ text: JSON.stringify({ error: 'invalid format' }) })
      .mockResolvedValueOnce({ text: JSON.stringify(fixedLf) })
      .mockImplementation(() => {
        throw new Error('Unexpected additional LLM call');
      });

    const { llmProvider, reasonerService } = buildServices(llmGenerate);
    const executor = new StrategyExecutor(strategy);

    const result = await executor.execute(llmProvider, reasonerService, initialContext);

    expect(result).toEqual(['fixed(ok).']);
    expect(llmGenerate).toHaveBeenCalledTimes(2);
  });

  test('uses default branch when error property is absent', async () => {
    const strategy = buildStrategy();
    const directLf = [
      {
        type: 'fact',
        predicate: 'direct',
        args: [{ type: 'atom', value: 'ok' }],
      },
    ];

    const llmGenerate = jest
      .fn()
      .mockResolvedValueOnce({ text: JSON.stringify(directLf) })
      .mockImplementation(() => {
        throw new Error('Conditional branch should not trigger retry call');
      });

    const { llmProvider, reasonerService } = buildServices(llmGenerate);
    const executor = new StrategyExecutor(strategy);

    const result = await executor.execute(llmProvider, reasonerService, initialContext);

    expect(result).toEqual(['direct(ok).']);
    expect(llmGenerate).toHaveBeenCalledTimes(1);
  });

  test('LF_To_Prolog converts rules with nested terms and negation', async () => {
    const strategy = {
      id: 'LF-Only',
      name: 'LF Conversion Only',
      result_variable: 'prolog_clauses',
      nodes: [
        {
          id: 'convert',
          type: 'LF_To_Prolog',
          input_variable: 'lf_json_object',
          output_variable: 'prolog_clauses',
        },
      ],
      edges: [],
    };

    const logicalForm = {
      type: 'rule',
      head: {
        predicate: 'mortal',
        args: [{ type: 'variable', name: 'X' }],
      },
      body: [
        {
          predicate: 'human',
          args: [{ type: 'variable', name: 'X' }],
        },
        {
          predicate: 'immortal',
          args: [{ type: 'variable', name: 'X' }],
          negated: true,
        },
        {
          type: 'term',
          predicate: 'has_pet',
          args: [
            { type: 'variable', name: 'X' },
            {
              type: 'term',
              predicate: 'animal',
              args: [{ type: 'atom', value: 'cerberus' }],
            },
          ],
        },
      ],
    };

    const executor = new StrategyExecutor(strategy);
    const llmProvider = { generate: jest.fn(() => Promise.reject(new Error('LLM should not be invoked'))) };
    const reasonerService = { executeQuery: jest.fn() };

    const result = await executor.execute(llmProvider, reasonerService, {
      lf_json_object: logicalForm,
    });

    expect(result).toEqual([
      "mortal(X) :- human(X), not(immortal(X)), has_pet(X, animal(cerberus)).",
    ]);
  });
});
