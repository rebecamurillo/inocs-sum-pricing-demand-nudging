"""The city instance version of a Play set: the one `play-data` builds and runs its days on, and
the one `play-export` reads them from (stories p1-5 and p2-2).

A version matches when it is on the data set and its parameters are the package defaults for
that data set with each parameter the set names replacing its default; among the built ones the
lowest-numbered is the set's. Reading it never creates or builds anything.
"""

from collections.abc import Mapping, Sequence

from pricing_demo.application.errors import PackageDefaultsMissing
from pricing_demo.application.ports.builds import Builds
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.package_fingerprints import PackageFingerprints
from pricing_demo.domain.city_datasets import CityDataset
from pricing_demo.domain.city_instances import (
    InstanceParameters,
    InstanceVersion,
    Number,
    parameters_from_defaults,
)
from pricing_demo.domain.play_data import expected_parameters
from pricing_demo.domain.runs import RunState


def expected_instance_parameters(
    fingerprints: PackageFingerprints, dataset: CityDataset, named: Mapping[str, Number]
) -> InstanceParameters:
    """The parameters of the set's version. Raises `PackageDefaultsMissing` when no package
    fingerprint is recorded."""
    fingerprint = fingerprints.latest()
    if fingerprint is None:
        raise PackageDefaultsMissing()
    return expected_parameters(
        parameters_from_defaults(fingerprint.defaults, dataset.preset), named
    )


def matching_versions(
    instances: CityInstances, dataset: CityDataset, expected: InstanceParameters
) -> list[InstanceVersion]:
    return [
        version
        for entry in instances.menu()
        if entry.instance.dataset_id == dataset.id
        for version in entry.versions
        if version.parameters == expected
    ]


def lowest_built(
    matches: Sequence[InstanceVersion], states: Mapping[str, RunState]
) -> InstanceVersion | None:
    built = [item for item in matches if states.get(item.id) is RunState.SUCCEEDED]
    return min(built, key=lambda item: item.number) if built else None


def built_instance_version(
    instances: CityInstances,
    builds: Builds,
    fingerprints: PackageFingerprints,
    dataset: CityDataset,
    set_parameters: Mapping[str, Number],
) -> str | None:
    """The id of the set's built instance version on the data set, or None."""
    expected = expected_instance_parameters(fingerprints, dataset, set_parameters)
    matches = matching_versions(instances, dataset, expected)
    found = lowest_built(matches, builds.latest_build_states([item.id for item in matches]))
    return None if found is None else found.id
