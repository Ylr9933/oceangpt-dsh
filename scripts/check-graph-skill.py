"""Integration check against the actual Forecast Skill and its evidence format."""
import argparse
import os
from pathlib import Path
import sys
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'python'))
from oceandsh.workflows.graph_server import local_api

parser = argparse.ArgumentParser()
parser.add_argument('--upstream', type=Path, default=root.parent / 'OceanGraph')
args = parser.parse_args()
folder = args.upstream / 'agent-skills' / 'oceangraph-forecast' / 'scripts'
if not (folder / 'ocean_context_retriever.py').is_file():
    parser.error('Provide the root of a trusted upstream OceanGraph checkout.')
sys.path.insert(0, str(folder.resolve()))
with local_api() as api, patch.dict(os.environ, api):
    from ocean_context_retriever import OceanGraphClient, OceanContextRetriever, EvidenceTopic
    client = OceanGraphClient(base_url=api['OCEANGRAPH_API_BASE_URL'], token=api['OCEANGRAPH_API_KEY'])
    retriever = OceanContextRetriever(client=client)
    topic = EvidenceTopic('Baltic salinity', 'Baltic Sea salinity', 'paper', '2000/2022', 3)
    papers = client.search_paper(topic.query, topic.top_k, topic.time_range)
    news = client.search_news('ocean', 3)
    if not papers.get('evidence') or not news.get('news'):
        raise SystemExit('Refresh Baltic Sea salinity papers and ocean news in Studio before running this check.')
    snippet = retriever._compact_paper_topic(topic, papers)
    events = retriever._compact_news_topic(EvidenceTopic('Ocean', 'ocean', 'news'), news)
    assert papers['evidence'][0]['title'][:25] in snippet
    assert news['news'][0]['title'][:25] in events
    assert all('2000' <= row['date'][:4] <= '2022' for row in papers['evidence'])
    print(f"Forecast Skill OK: {len(papers['evidence'])} papers and {len(news['news'])} news items formatted.")
