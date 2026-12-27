import { resourceFromAttributes } from "@opentelemetry/resources";
import { randomUUID } from "node:crypto";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import type { Counter, Histogram, UpDownCounter } from "@opentelemetry/api";
import { env } from "../config/env";

let provider:MeterProvider|undefined;
let meter:ReturnType<MeterProvider["getMeter"]>|undefined;
const counters=new Map<string,Counter>();
const histograms=new Map<string,Histogram>();
const gauges=new Map<string,UpDownCounter>();

// Opt-in only. No telemetry leaves the process unless an operator sets an endpoint.
export function startOpenTelemetry(url=env.OTEL_METRICS_URL,serviceName="nushub-api"){
  if(provider||!url)return;
  provider=new MeterProvider({resource:resourceFromAttributes({"service.name":serviceName,"service.instance.id":randomUUID()}),readers:[new PeriodicExportingMetricReader({
    exporter:new OTLPMetricExporter({url,timeoutMillis:2000,concurrencyLimit:1}),
    exportIntervalMillis:5000,exportTimeoutMillis:2500,
  })]});
  meter=provider.getMeter("nushub", "1.0.0");
}
export async function stopOpenTelemetry(){
  await provider?.shutdown();
  provider=undefined;meter=undefined;counters.clear();histograms.clear();gauges.clear();
}
export async function flushOpenTelemetry(){await provider?.forceFlush();}
export function otelCount(name:string,value:number){
  if(!meter)return;
  let instrument=counters.get(name);
  if(!instrument){instrument=meter.createCounter(name);counters.set(name,instrument);}
  instrument.add(value);
}
export function otelObserve(name:string,value:number){
  if(!meter)return;
  let instrument=histograms.get(name);
  if(!instrument){instrument=meter.createHistogram(name,{unit:"ms"});histograms.set(name,instrument);}
  instrument.record(value);
}
export function otelAdjust(name:string,delta:number){
  if(!meter)return;
  let instrument=gauges.get(name);
  if(!instrument){instrument=meter.createUpDownCounter(name);gauges.set(name,instrument);}
  instrument.add(delta);
}
