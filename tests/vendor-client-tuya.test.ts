import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isTuyaBatteryDpCode,
  isTuyaBatteryPercentageCode,
  parseTuyaBatteryValue,
  shouldEnrichTuyaShadow,
} from '@/lib/vendors/tuya/dp-parser';
import {
  autoDetectDpConfig,
  extractMetricsFromStatus,
  fetchBatchFactoryInfos,
  fetchBatchStatuses,
  fetchDeviceShadowProperties,
  fetchDeviceSpecification,
  fetchTuyaAutomations,
  fetchTuyaDeviceLogs,
  fetchTuyaDeviceReportLogs,
  fetchTuyaDevices,
  fetchTuyaRoomMapping,
  formatMacAddress,
  getTuyaConfig,
  mergeRawDpStatuses,
  normalizeTuyaRule,
  resolveTuyaHomeIds,
} from '@/lib/vendors/tuya-client';

function stubTuyaEnv(region = 'weu', userUid = 'uid-1') {
  vi.stubEnv('TUYA_ACCESS_ID', 'tuya-id');
  vi.stubEnv('TUYA_ACCESS_SECRET', 'tuya-secret');
  vi.stubEnv('TUYA_REGION', region);
  vi.stubEnv('TUYA_USER_UID', userUid);
}

function makeTuyaFetchRouter(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>
) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/v1.0/token') {
      return new Response(
        JSON.stringify({
          success: true,
          result: { access_token: 'tok-tuya', expire_time: 7200 },
        }),
        { status: 200 }
      );
    }
    return handler(url, init);
  });
}

describe('tuya-client', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads config, handles missing credentials, and clears cache on code 1010', async () => {
    vi.stubEnv('TUYA_ACCESS_ID', '');
    vi.stubEnv('TUYA_ACCESS_SECRET', '');
    expect(getTuyaConfig().configured).toBe(false);
    await expect(fetchTuyaDevices()).rejects.toThrow(/manquants/);

    stubTuyaEnv('unknown-region', '');
    expect(getTuyaConfig().baseUrl).toBe('https://openapi.tuyaeu.com');

    // Trigger token error
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ success: false, code: 1004, msg: 'sign invalid' }), {
          status: 200,
        })
      )
    );
    await expect(fetchTuyaDevices()).rejects.toThrow(/sign invalid/);

    // Trigger valid token then code 1010 token expired
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter(() =>
        new Response(JSON.stringify({ success: false, code: 1010, msg: 'token expired' }), {
          status: 200,
        })
      )
    );
    await expect(fetchTuyaDevices()).rejects.toThrow(/1010/);
  });

  it('fetches devices via userUid and falls back to paginated associated-users', async () => {
    stubTuyaEnv('eu', 'uid-123');
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter((url) => {
        if (url.pathname === '/v1.0/users/uid-123/devices') {
          return new Response(
            JSON.stringify({
              success: true,
              result: [{ id: 'd1', name: 'Prise 1', category: 'cz', owner_id: 42 }],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ success: false }), { status: 404 });
      })
    );
    const byUid = await fetchTuyaDevices();
    expect(byUid).toHaveLength(1);
    expect(byUid[0].id).toBe('d1');

    // Fallback when userUid request fails
    let pageCalls = 0;
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter((url) => {
        if (url.pathname === '/v1.0/users/uid-123/devices') {
          return new Response(JSON.stringify({ success: false, code: 2001, msg: 'no perm' }), {
            status: 200,
          });
        }
        if (url.pathname === '/v1.0/iot-01/associated-users/devices') {
          pageCalls++;
          if (pageCalls === 1) {
            return new Response(
              JSON.stringify({
                success: true,
                result: {
                  devices: [{ id: 'd2', name: 'Capteur', category: 'wsdcg' }],
                  has_more: true,
                  last_row_key: 'rk2',
                },
              }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                devices: [{ id: 'd3', name: 'Contact', category: 'mcs' }],
                has_more: false,
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ success: false }), { status: 404 });
      })
    );
    const paged = await fetchTuyaDevices();
    expect(paged.map((d) => d.id)).toEqual(['d2', 'd3']);
  });

  it('resolves home IDs and maps rooms via v2 space and v1 fallback', async () => {
    stubTuyaEnv('eu', 'uid-1');
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter((url) => {
        if (url.pathname === '/v1.0/users/uid-1/homes') {
          return new Response(
            JSON.stringify({ success: true, result: [{ home_id: 100 }, { id: 200 }] }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v2.0/cloud/space/child' && url.searchParams.get('space_id') === '100') {
          return new Response(
            JSON.stringify({ success: true, result: [301, { space_id: 302 }] }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v2.0/cloud/space/301') {
          return new Response(JSON.stringify({ success: true, result: { name: 'Salon' } }), {
            status: 200,
          });
        }
        if (url.pathname === '/v2.0/cloud/space/302') {
          return new Response(JSON.stringify({ success: true, result: { name: 'Cuisine' } }), {
            status: 200,
          });
        }
        if (url.pathname === '/v2.0/cloud/thing/space/device') {
          const sid = url.searchParams.get('space_ids');
          return new Response(
            JSON.stringify({
              success: true,
              result: { data: [{ id: sid === '301' ? 'd1' : 'd2' }] },
            }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v2.0/cloud/space/child' && url.searchParams.get('space_id') === '200') {
          return new Response(JSON.stringify({ success: true, result: [] }), { status: 200 });
        }
        if (url.pathname === '/v1.0/homes/200/rooms') {
          return new Response(
            JSON.stringify({ success: true, result: { rooms: [{ room_id: 9, name: 'Garage' }] } }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v1.0/homes/200/rooms/9/devices') {
          return new Response(JSON.stringify({ success: true, result: [{ id: 'd3' }] }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ success: false, msg: 'unexpected' }), { status: 404 });
      })
    );

    const homes = await resolveTuyaHomeIds([{ id: 'd1', name: 'A', category: 'cz', owner_id: 100 }]);
    expect(homes.homeIds).toEqual(expect.arrayContaining(['100', '200']));

    const mapped = await fetchTuyaRoomMapping([
      { id: 'd1', name: 'A', category: 'cz', uid: 'uid-1' },
    ]);
    expect(mapped.roomNames).toEqual(expect.arrayContaining(['Salon', 'Cuisine', 'Garage']));
    expect(mapped.deviceRoomMap.get('d1')).toBe('Salon');
    expect(mapped.deviceRoomMap.get('d2')).toBe('Cuisine');
    expect(mapped.deviceRoomMap.get('d3')).toBe('Garage');

    // Warning when no homes/rooms and error occurred
    vi.stubEnv('TUYA_USER_UID', '');
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter(() =>
        new Response(JSON.stringify({ success: false, code: 1106, msg: 'perm denied' }), {
          status: 200,
        })
      )
    );
    const failed = await fetchTuyaRoomMapping([]);
    expect(failed.warning).toMatch(/perm denied/);
  });

  it('normalizes automation rules across condition/action categories and fetches v2/v1 automations', async () => {
    const nowIso = '2026-12-20T10:00:00.000Z';
    expect(normalizeTuyaRule({}, 'h1', 'automation', nowIso)).toBeNull();

    const rule = normalizeTuyaRule(
      {
        rule_id: 'r1',
        name: 'Chauffage Matin',
        status: 'disable',
        decision_expr: 'and',
        effective_time: { start_time: '07:00', end_time: '22:00', loops: '1111100' },
        conditions: [
          { entity_type: 4, expr: [{ time: '07:30' }] },
          { entity_type: 3, expr: [{ weather_code: 'temp', comparator: '<', weather_value: 10 }] },
          { entity_type: 5, expr: [{ code: 'enter', value: true }] },
          { entity_type: 1, dev_id: 'd1', expr: [{ status_code: 'temp', comparator: '<', status_value: 19 }] },
          { entity_name: 'Autre cond' },
        ],
        actions: [
          { action_executor: 'delay', executor_property: { minutes: 2, seconds: 30 } },
          { action_executor: 'delay', executor_property: { time: '00:05' } },
          { action_executor: 'delay', executor_property: {} },
          { action_executor: 'appPushTrigger' },
          { action_executor: 'ruleEnable', entity_name: 'Nuit' },
          { action_executor: 'ruleDisable', entity_name: 'Jour' },
          { action_executor: 'sceneTrigger', entity_name: 'Confort' },
          {
            action_executor: 'dpIssue',
            dev_id: 'd1',
            executor_property: { function_code: 'switch', function_value: true, extra: false },
          },
          { action_executor: 'custom', executor_property: { mode: 'eco' } },
          { action_executor: 'empty' },
        ],
      },
      'h1',
      'automation',
      nowIso
    );
    expect(rule).not.toBeNull();
    expect(rule?.enabled).toBe(false);
    expect(rule?.matchType).toBe('all');
    expect(rule?.conditions.map((c) => c.category)).toEqual([
      'timer',
      'weather',
      'geofence',
      'device',
      'other',
    ]);
    expect(rule?.actions[0].summary).toContain('2 min 30 s');
    expect(rule?.actions[3].category).toBe('notification');
    expect(rule?.actions[4].summary).toContain('Activer scénario');
    expect(rule?.actions[7].summary).toContain('switch: ON');

    const scene = normalizeTuyaRule(
      { scene_id: 's1', name: 'Départ', match_type: 2, status: 1 },
      'h1',
      'scene',
      nowIso
    );
    expect(scene?.ruleType).toBe('scene');
    expect(scene?.matchType).toBe('manual');
    expect(scene?.enabled).toBe(true);

    // Fetch v2 + v1 fallback
    stubTuyaEnv('eu', 'uid-1');
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter((url) => {
        if (url.pathname === '/v1.0/users/uid-1/homes') {
          return new Response(
            JSON.stringify({ success: true, result: [{ home_id: 'h1' }, { home_id: 'h2' }] }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v2.0/cloud/scene/rule' && url.searchParams.get('space_id') === 'h1') {
          const type = url.searchParams.get('type');
          if (type === 'automation') {
            return new Response(
              JSON.stringify({
                success: true,
                result: { list: [{ rule_id: 'auto-1', name: 'Auto 1' }] },
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ success: true, result: [] }), { status: 200 });
        }
        if (url.pathname === '/v2.0/cloud/scene/rule/auto-1') {
          return new Response(
            JSON.stringify({
              success: true,
              result: { conditions: [{ entity_type: 4, expr: [{ time: '08:00' }] }], actions: [] },
            }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v2.0/cloud/scene/rule' && url.searchParams.get('space_id') === 'h2') {
          return new Response(JSON.stringify({ success: false, msg: 'no v2' }), { status: 200 });
        }
        if (url.pathname === '/v1.0/homes/h2/automations') {
          return new Response(
            JSON.stringify({ success: true, result: [{ automation_id: 'v1-a', name: 'V1 Auto' }] }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v1.0/homes/h2/automations/v1-a') {
          return new Response(JSON.stringify({ success: true, result: { actions: [] } }), {
            status: 200,
          });
        }
        if (url.pathname === '/v1.0/homes/h2/scenes') {
          return new Response(
            JSON.stringify({ success: true, result: [{ id: 'v1-s', name: 'V1 Scene' }] }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ success: false }), { status: 404 });
      })
    );

    const autos = await fetchTuyaAutomations([{ id: 'd1', name: 'A', category: 'cz' }]);
    expect(autos.automations.map((a) => a.id)).toEqual(['auto-1', 'v1-a', 'v1-s']);

    // Warning when nothing imported and error occurred
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter(() =>
        new Response(JSON.stringify({ success: false, code: 28841101, msg: 'no quota' }), {
          status: 200,
        })
      )
    );
    const failedAutos = await fetchTuyaAutomations([{ id: 'd1', name: 'A', category: 'cz' }]);
    expect(failedAutos.warning).toMatch(/no quota/);
  });

  it('fetches device specification, batch statuses, factory infos, report logs, and device logs', async () => {
    stubTuyaEnv('eu', 'uid-1');
    let reportPage = 0;
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter((url) => {
        if (url.pathname === '/v1.0/iot-03/devices/d1/specification') {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                status: [
                  { code: 'cur_power', type: 'Integer', values: '{"scale":1,"unit":"W"}' },
                  { code: 'bad', type: 'String', values: '{oops' },
                ],
                functions: [{ code: 'switch', type: 'Boolean' }],
              },
            }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v1.0/iot-03/devices/status') {
          return new Response(
            JSON.stringify({
              success: true,
              result: [{ id: 'd1', status: [{ code: 'cur_power', value: 500 }] }],
            }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v1.0/devices/factory-infos') {
          return new Response(
            JSON.stringify({ success: true, result: [{ id: 'd1', mac: 'aabbccddeeff' }] }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v1.0/iot-03/devices/d1/report-logs') {
          reportPage++;
          if (reportPage === 1) {
            return new Response(
              JSON.stringify({
                success: true,
                result: {
                  has_more: true,
                  last_row_key: 'p2',
                  logs: Array.from({ length: 10 }, (_, idx) => ({
                    code: 'doorcontact_state',
                    value: idx % 2 === 0,
                    event_time: 1_700_000_000 + idx,
                  })),
                },
              }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                has_more: false,
                logs: [{ code: 'doorcontact_state', value: false, event_time: 1_700_000_020_000 }],
              },
            }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v1.0/devices/d1/logs') {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                logs: [
                  { code: 'switch', value: 'true', event_time: 1_700_000_005, event_id: 7 },
                ],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ success: false, msg: 'fail' }), { status: 404 });
      })
    );

    const spec = await fetchDeviceSpecification('d1');
    expect(spec.cur_power).toEqual({ code: 'cur_power', type: 'Integer', scale: 1, unit: 'W' });

    const statuses = await fetchBatchStatuses(['d1']);
    expect(statuses.get('d1')).toEqual([{ code: 'cur_power', value: 500 }]);
    expect((await fetchBatchStatuses([])).size).toBe(0);

    const factory = await fetchBatchFactoryInfos(['d1']);
    expect(factory.get('d1')).toEqual({ mac: 'AA:BB:CC:DD:EE:FF' });
    expect((await fetchBatchFactoryInfos([])).size).toBe(0);

    const reportLogs = await fetchTuyaDeviceReportLogs({
      deviceId: 'd1',
      codes: ['doorcontact_state'],
      startTimeMs: 1000,
      endTimeMs: 2000,
      size: 10,
      maxPages: 3,
    });
    expect(reportLogs).toHaveLength(11);
    expect(reportLogs[0].eventTimeMs).toBe(1_700_000_000_000);

    const deviceLogs = await fetchTuyaDeviceLogs({
      deviceId: 'd1',
      startTimeMs: 1000,
      endTimeMs: 2000,
    });
    expect(deviceLogs).toEqual([
      { code: 'switch', value: 'true', eventTimeMs: 1_700_000_005_000, eventId: 7 },
    ]);

    // Invalid time bounds & unconfigured short-circuits
    expect(
      await fetchTuyaDeviceReportLogs({
        deviceId: 'd1',
        codes: [],
        startTimeMs: 1000,
        endTimeMs: 2000,
      })
    ).toEqual([]);
    expect(
      await fetchTuyaDeviceLogs({ deviceId: 'd1', startTimeMs: 2000, endTimeMs: 1000 })
    ).toEqual([]);

    // Error resilience
    vi.stubGlobal('fetch', makeTuyaFetchRouter(() => new Response('boom', { status: 500 })));
    expect(await fetchDeviceSpecification('d1')).toEqual({});
    expect((await fetchBatchFactoryInfos(['d1'])).size).toBe(0);
    expect(
      await fetchTuyaDeviceLogs({ deviceId: 'd1', startTimeMs: 1000, endTimeMs: 2000 })
    ).toEqual([]);
    expect(
      await fetchTuyaDeviceReportLogs({
        deviceId: 'd1',
        codes: ['a'],
        startTimeMs: 1000,
        endTimeMs: 2000,
      })
    ).toEqual([]);
  });

  it('auto-detects specs/heuristics and extracts battery/contact string variants', () => {
    expect(formatMacAddress('short-mac')).toBe('SHORT-MAC');

    const { dpConfig, category } = autoDetectDpConfig(
      [
        { code: 'cur_voltage', value: 2300 },
        { code: 'temp_value', value: 4000 }, // ignored for lighting category
        { code: 'battery_state', value: 'middle' },
        { code: 'switch_1', value: 'open' },
      ],
      {},
      'dj'
    );
    expect(dpConfig.voltage?.scale).toBe(0.1);
    expect(dpConfig.temp).toBeUndefined();
    expect(category).toBeDefined();

    const mcs = autoDetectDpConfig(
      [
        { code: 'battery_state', value: 'low' },
        { code: 'switch', value: 'closed' },
      ],
      {},
      'mcs'
    );
    expect(mcs.dpConfig.contact?.code).toBe('switch');

    expect(
      extractMetricsFromStatus(
        [
          { code: 'battery_state', value: 'high' },
          { code: 'doorcontact_state', value: 'alarm' },
        ],
        { battery: { code: 'battery_state', scale: 1 }, contact: { code: 'doorcontact_state', scale: 1 } }
      )
    ).toMatchObject({ batteryPct: 100, contactOpen: true });

    expect(
      extractMetricsFromStatus(
        [
          { code: 'battery_state', value: 'medium' },
          { code: 'doorcontact_state', value: 1 },
        ],
        { battery: { code: 'battery_state', scale: 1 }, contact: { code: 'doorcontact_state', scale: -1 } }
      )
    ).toMatchObject({ batteryPct: 60, contactOpen: false });

    expect(
      extractMetricsFromStatus(
        [
          { code: 'battery_state', value: 'low' },
          { code: 'doorcontact_state', value: 'closed' },
        ],
        { battery: { code: 'battery_state', scale: 1 }, contact: { code: 'doorcontact_state', scale: 1 } }
      )
    ).toMatchObject({ batteryPct: 15, contactOpen: false });
  });

  it('sorts unsorted Tuya report/device logs and handles sub-request failures gracefully', async () => {
    stubTuyaEnv('weu', 'uid-1');
    const fetchMock = makeTuyaFetchRouter((url) => {
      if (url.pathname.includes('/report-logs')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              logs: [
                { code: 'doorcontact_state', value: 'true', event_time: 1_700_000_200_000 },
                { code: 'doorcontact_state', value: 'false', event_time: 1_700_000_100_000 },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.pathname.includes('/logs')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              logs: [
                { code: 'switch_1', value: 'true', event_time: 1_700_000_300_000 },
                { code: 'switch_1', value: 'false', event_time: 1_700_000_050_000 },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.pathname.includes('/users/uid-1/homes')) {
        return new Response(JSON.stringify({ success: true, result: [{ home_id: 'h1' }] }), { status: 200 });
      }
      if (url.pathname.includes('/homes/h1/rooms')) {
        return new Response('err', { status: 500 });
      }
      if (url.pathname.includes('/homes/h1/devices')) {
        return new Response('err', { status: 500 });
      }
      if (url.pathname.includes('/automations')) {
        return new Response('err', { status: 500 });
      }
      return new Response(JSON.stringify({ success: true, result: [] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const reportLogs = await fetchTuyaDeviceReportLogs({
      deviceId: 'd1',
      codes: ['doorcontact_state'],
      startTimeMs: 1_700_000_000_000,
      endTimeMs: 1_700_000_500_000,
    });
    expect(reportLogs).toHaveLength(2);
    expect(reportLogs[0].eventTimeMs).toBeLessThan(reportLogs[1].eventTimeMs);

    const devLogs = await fetchTuyaDeviceLogs({
      deviceId: 'd1',
      startTimeMs: 1_700_000_000_000,
      endTimeMs: 1_700_000_500_000,
    });
    expect(devLogs).toHaveLength(2);
    expect(devLogs[0].eventTimeMs).toBeLessThan(devLogs[1].eventTimeMs);

    const roomMap = await fetchTuyaRoomMapping([]);
    expect(roomMap.deviceRoomMap.size).toBe(0);

    const autos = await fetchTuyaAutomations();
    expect(autos.automations).toEqual([]);
  });

  it('auto-detects Tuya PIR, HPS mmWave, and dual-tech HPS+PIR prioritizing presence over PIR', () => {
    const pir = autoDetectDpConfig(
      [
        { code: 'pir', value: 'none' },
        { code: 'battery_percentage', value: 85 },
      ],
      {},
      'pir'
    );
    expect(pir.dpConfig.motion).toEqual({ code: 'pir', scale: 1 });
    expect(pir.category).toBe('motion');

    const dualHps = autoDetectDpConfig(
      [
        { code: 'pir', value: 'pir' },
        { code: 'presence_state', value: 'presence' },
        { code: 'target_dis_closest', value: 180 },
      ],
      {},
      'hps'
    );
    expect(dualHps.dpConfig.motion).toEqual({ code: 'presence_state', scale: 1 });
    expect(dualHps.category).toBe('motion');
  });

  it('auto-detects extended Tuya battery DP codes and parses string battery levels', () => {
    const battLevel = autoDetectDpConfig(
      [{ code: 'battery_level', value: 78 }],
      {},
      'hps'
    );
    expect(battLevel.dpConfig.battery).toEqual({ code: 'battery_level', scale: 1 });

    const residual = autoDetectDpConfig(
      [{ code: 'residual_electricity', value: 64 }],
      {},
      'pir'
    );
    expect(residual.dpConfig.battery).toEqual({ code: 'residual_electricity', scale: 1 });

    expect(
      extractMetricsFromStatus([{ code: 'battery_state', value: 'full' }], {
        battery: { code: 'battery_state', scale: 1 },
      }).batteryPct
    ).toBe(100);
    expect(
      extractMetricsFromStatus([{ code: 'battery_state', value: 'normal' }], {
        battery: { code: 'battery_state', scale: 1 },
      }).batteryPct
    ).toBe(60);
    expect(
      extractMetricsFromStatus([{ code: 'battery_state', value: 'verylow' }], {
        battery: { code: 'battery_state', scale: 1 },
      }).batteryPct
    ).toBe(5);
    expect(
      extractMetricsFromStatus([{ code: 'battery_state', value: 'empty' }], {
        battery: { code: 'battery_state', scale: 1 },
      }).batteryPct
    ).toBe(5);
  });

  it('recognizes extended battery DP variants and ignores voltage DPs for percentage mapping', () => {
    expect(isTuyaBatteryDpCode('battery_status')).toBe(true);
    expect(isTuyaBatteryDpCode('batttery')).toBe(true);
    expect(isTuyaBatteryPercentageCode('batttery')).toBe(true);
    expect(isTuyaBatteryDpCode('va_battery_percentage')).toBe(true);
    expect(isTuyaBatteryDpCode('bat_percentage')).toBe(true);
    expect(isTuyaBatteryDpCode('electricity_left')).toBe(true);
    expect(isTuyaBatteryDpCode('battery_voltage')).toBe(true);
    expect(isTuyaBatteryDpCode('low_battery')).toBe(true);
    expect(isTuyaBatteryDpCode('cur_power')).toBe(false);
    expect(isTuyaBatteryDpCode('')).toBe(false);

    expect(
      autoDetectDpConfig([{ code: 'batttery', value: 20 }], {}, 'hps').dpConfig.battery
    ).toEqual({ code: 'batttery', scale: 1 });
    expect(
      extractMetricsFromStatus([{ code: 'batttery', value: 20 }], {
        battery: { code: 'batttery', scale: 1 },
      }).batteryPct
    ).toBe(20);

    expect(isTuyaBatteryPercentageCode('va_battery_percentage')).toBe(true);
    expect(isTuyaBatteryPercentageCode('battery_voltage')).toBe(false);
    expect(isTuyaBatteryPercentageCode('battery_alarm')).toBe(false);
    expect(isTuyaBatteryPercentageCode('low_battery')).toBe(false);

    expect(parseTuyaBatteryValue('battery_percentage', null)).toEqual({
      pct: null,
      isLowBattery: false,
    });
    expect(parseTuyaBatteryValue('battery_percentage', '85%')).toEqual({
      pct: 85,
      isLowBattery: false,
    });
    expect(parseTuyaBatteryValue('battery_status', 'mid')).toEqual({
      pct: 60,
      isLowBattery: false,
    });
    expect(parseTuyaBatteryValue('battery_status', 'critical')).toEqual({
      pct: 5,
      isLowBattery: true,
    });
    expect(parseTuyaBatteryValue('battery_voltage', 3050)).toEqual({
      pct: null,
      isLowBattery: false,
    });
    expect(parseTuyaBatteryValue('low_battery', true)).toEqual({
      pct: null,
      isLowBattery: true,
    });
    expect(parseTuyaBatteryValue('battery_alarm', 'alarm')).toEqual({
      pct: null,
      isLowBattery: true,
    });
    expect(parseTuyaBatteryValue('battery_alarm', 1)).toEqual({
      pct: null,
      isLowBattery: true,
    });
    expect(parseTuyaBatteryValue('battery_alarm', 'normal')).toEqual({
      pct: null,
      isLowBattery: false,
    });

    expect(
      autoDetectDpConfig([{ code: 'battery_status', value: 'high' }], {}, 'hps').dpConfig.battery
    ).toEqual({ code: 'battery_status', scale: 1 });
    expect(
      autoDetectDpConfig([{ code: 'va_battery_percentage', value: 88 }], {}, 'hps').dpConfig.battery
    ).toEqual({ code: 'va_battery_percentage', scale: 1 });
    expect(
      autoDetectDpConfig([{ code: 'bat_percentage', value: 73 }], {}, 'hps').dpConfig.battery
    ).toEqual({ code: 'bat_percentage', scale: 1 });
    expect(
      autoDetectDpConfig([{ code: 'electricity_left', value: 52 }], {}, 'hps').dpConfig.battery
    ).toEqual({ code: 'electricity_left', scale: 1 });
    expect(
      autoDetectDpConfig([{ code: 'custom_battery_pct', value: 64 }], {}, 'hps').dpConfig.battery
    ).toBeUndefined();
    expect(
      autoDetectDpConfig([{ code: 'va_batt_val', value: 91 }], {}, 'hps').dpConfig.battery
    ).toEqual({ code: 'va_batt_val', scale: 1 });
    expect(
      autoDetectDpConfig([{ code: 'battery_voltage', value: 3000 }], {}, 'hps').dpConfig.battery
    ).toBeUndefined();
  });

  it('merges DP statuses, fetches Thing Shadow properties with v1 fallback, and gates enrichment', async () => {
    expect(
      mergeRawDpStatuses(
        [
          { code: 'presence_state', value: 'none' },
          { code: 'battery_percentage', value: null },
        ],
        [
          { code: 'presence_state', value: 'presence' },
          { code: 'battery_percentage', value: 84 },
          { code: '  ', value: 1 },
          { code: 'ignored', value: undefined },
        ],
        null
      )
    ).toEqual([
      { code: 'presence_state', value: 'none' },
      { code: 'battery_percentage', value: 84 },
    ]);

    expect(shouldEnrichTuyaShadow({ tuyaCategory: 'hps' }, [{ code: 'presence_state', value: 'none' }])).toBe(true);
    expect(
      shouldEnrichTuyaShadow({ tuyaCategory: 'hps' }, [{ code: 'battery_percentage', value: 84 }])
    ).toBe(false);
    expect(shouldEnrichTuyaShadow({ tuyaCategory: 'cz' }, [{ code: 'switch_1', value: true }])).toBe(false);
    expect(
      shouldEnrichTuyaShadow(
        { tuyaCategory: 'cz', dpConfig: { powerSource: 'battery' } },
        [{ code: 'switch_1', value: true }]
      )
    ).toBe(true);
    expect(shouldEnrichTuyaShadow({ category: 'motion' }, [])).toBe(true);

    expect(await fetchDeviceShadowProperties('')).toEqual([]);

    stubTuyaEnv();
    vi.stubGlobal(
      'fetch',
      makeTuyaFetchRouter((url) => {
        if (url.pathname === '/v2.0/cloud/thing/hps-1/shadow/properties') {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                properties: [
                  { code: 'presence_state', value: 'none' },
                  { code: 'battery_percentage', value: 91 },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (url.pathname === '/v2.0/cloud/thing/hps-2/shadow/properties') {
          return new Response(JSON.stringify({ success: false, code: 28841101, msg: 'No perms' }), {
            status: 403,
          });
        }
        if (url.pathname === '/v1.0/devices/hps-2/status') {
          return new Response(
            JSON.stringify({
              success: true,
              result: [{ code: 'battery_percentage', value: 72 }],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ success: false, code: 500, msg: 'err' }), { status: 500 });
      })
    );

    expect(await fetchDeviceShadowProperties('hps-1')).toEqual([
      { code: 'presence_state', value: 'none' },
      { code: 'battery_percentage', value: 91 },
    ]);
    expect(await fetchDeviceShadowProperties('hps-2')).toEqual([
      { code: 'battery_percentage', value: 72 },
    ]);
    expect(await fetchDeviceShadowProperties('hps-3')).toEqual([]);
  });

  it('filters out internal Tuya system/cloud-hub rules and soft-deleted rules while keeping user rules', () => {
    const nowIso = '2026-12-29T12:36:51.934Z';

    // Exact hidden cloud-hub rule returned by Tuya Cloud API
    expect(
      normalizeTuyaRule(
        {
          id: '42cKWH322nMZahOE',
          name: 'timo_cloud_hub_rule_cloud653ad59b5a629c002339ef5f',
          type: 'automation',
          enabled: true,
          conditions: [
            { entity_type: 1, entity_id: 'cloud653ad59b5a629c002339ef5f', expr: [] },
            {
              entity_type: 1,
              entity_id: 'bf97f6d8bd18f37896g4nj',
              expr: [{ status_code: 'presence_state', comparator: '==', status_value: 'presence' }],
            },
          ],
          actions: [{ action_executor: 'alarm_parse', executor_property: {} }],
        },
        '21337561',
        'automation',
        nowIso
      )
    ).toBeNull();

    // Any rule whose sole action executor is alarm_parse
    expect(
      normalizeTuyaRule(
        {
          id: 'sys-alarm-parse',
          name: 'Internal security parser',
          actions: [{ action_executor: 'alarm_parse', executor_property: {} }],
        },
        '21337561',
        'automation',
        nowIso
      )
    ).toBeNull();

    // Soft-deleted flags
    expect(
      normalizeTuyaRule(
        { id: 'del-1', name: 'Old rule', is_deleted: true, actions: [] },
        '21337561',
        'automation',
        nowIso
      )
    ).toBeNull();
    expect(
      normalizeTuyaRule(
        { id: 'del-2', name: 'Old rule 2', deleted: true, actions: [] },
        '21337561',
        'automation',
        nowIso
      )
    ).toBeNull();

    // Legitimate user rules remain intact
    expect(
      normalizeTuyaRule(
        {
          id: 'user-1',
          name: 'Ouvre cloison matin',
          type: 'automation',
          enabled: true,
          actions: [{ action_executor: 'dpIssue', dev_id: 'd1', executor_property: { switch_1: true } }],
        },
        '21337561',
        'automation',
        nowIso
      )?.name
    ).toBe('Ouvre cloison matin');
    expect(
      normalizeTuyaRule(
        {
          id: 'user-2',
          name: 'Alarme vacances',
          type: 'scene',
          enabled: true,
          actions: [{ action_executor: 'ruleEnable', entity_id: 'user-1' }],
        },
        '21337561',
        'scene',
        nowIso
      )?.name
    ).toBe('Alarme vacances');
  });
});
