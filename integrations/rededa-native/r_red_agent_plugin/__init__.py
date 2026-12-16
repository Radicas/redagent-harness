"""RedEDA loader entry points."""
from importlib import import_module


def get_info_module():
    return import_module('.r_info', __package__)


def get_plugin_module():
    return import_module('.r_red_agent_plugin', __package__)
