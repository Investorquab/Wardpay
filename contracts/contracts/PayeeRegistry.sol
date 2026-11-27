// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title PayeeRegistry
/// @notice Vendors publish where they get paid. A change of payout address only takes effect
///         after a public waiting period, so an attacker who takes over a vendor's billing agent,
///         or briefly its owner key, cannot redirect payments on the same day.
/// @dev Payers (and Wardpay) call `isPayable` before paying. The vendor's `agent` key may sign
///      invoices off-chain but has no power here: only the owner changes routes.
contract PayeeRegistry {
    struct Route {
        uint64 chainId;
        address token;
        address payTo;
    }

    struct Vendor {
        string name;
        address agent;
        uint64 registeredAt;
        uint64 routesChangedAt;
    }

    uint256 public constant MAX_ROUTES = 8;
    uint256 public constant MAX_NAME_BYTES = 64;

    /// @notice Seconds a proposed route change waits before it can take effect.
    uint256 public immutable DELAY;

    mapping(address owner => Vendor) private _vendors;
    mapping(address owner => Route[]) private _routes;
    mapping(address owner => Route[]) private _pendingRoutes;
    mapping(address owner => uint64) private _pendingEta;

    event VendorRegistered(address indexed owner, string name, address agent);
    event RoutesSet(address indexed owner, Route[] routes);
    event RoutesProposed(address indexed owner, Route[] routes, uint64 eta);
    event RoutesCancelled(address indexed owner);
    event AgentChanged(address indexed owner, address agent);

    error AlreadyRegistered();
    error NotRegistered();
    error BadName();
    error BadAgent();
    error BadRoutes();
    error DuplicateRoute(uint64 chainId, address token);
    error NoPendingChange();
    error TooEarly(uint64 eta);

    constructor(uint256 delay) {
        DELAY = delay;
    }

    // ------------------------------------------------------------------ writes

    /// @notice Register the caller as a vendor. The first routes apply at once: there is no earlier
    ///         address to protect. Payers add a vendor by its owner address, received out of band.
    function register(string calldata name, address agent, Route[] calldata routes) external {
        if (_vendors[msg.sender].registeredAt != 0) revert AlreadyRegistered();
        _checkName(name);
        if (agent == address(0)) revert BadAgent();
        _checkRoutes(routes);

        _vendors[msg.sender] = Vendor({
            name: name,
            agent: agent,
            registeredAt: uint64(block.timestamp),
            routesChangedAt: uint64(block.timestamp)
        });
        _copy(_routes[msg.sender], routes);

        emit VendorRegistered(msg.sender, name, agent);
        emit RoutesSet(msg.sender, routes);
    }

    /// @notice Propose new routes. They replace the current ones only after `DELAY` seconds,
    ///         and the proposal is public from now on. A new proposal replaces an older one and
    ///         restarts the wait.
    function proposeRoutes(Route[] calldata routes) external returns (uint64 eta) {
        _requireVendor(msg.sender);
        _checkRoutes(routes);
        eta = uint64(block.timestamp + DELAY);
        _copy(_pendingRoutes[msg.sender], routes);
        _pendingEta[msg.sender] = eta;
        emit RoutesProposed(msg.sender, routes, eta);
    }

    /// @notice Put a vendor's proposed routes in force once the wait is over. Anyone may call it.
    function executeRoutes(address owner) external {
        uint64 eta = _pendingEta[owner];
        if (eta == 0) revert NoPendingChange();
        if (block.timestamp < eta) revert TooEarly(eta);
        Route[] storage pending = _pendingRoutes[owner];
        Route[] storage current = _routes[owner];
        while (current.length > 0) current.pop();
        for (uint256 i = 0; i < pending.length; i++) current.push(pending[i]);
        delete _pendingRoutes[owner];
        delete _pendingEta[owner];
        _vendors[owner].routesChangedAt = uint64(block.timestamp);
        emit RoutesSet(owner, current);
    }

    /// @notice Withdraw a proposed change before it takes effect.
    function cancelRoutes() external {
        if (_pendingEta[msg.sender] == 0) revert NoPendingChange();
        delete _pendingRoutes[msg.sender];
        delete _pendingEta[msg.sender];
        emit RoutesCancelled(msg.sender);
    }

    /// @notice Replace the hot key allowed to sign invoices. It never controls routes.
    function setAgent(address agent) external {
        _requireVendor(msg.sender);
        if (agent == address(0)) revert BadAgent();
        _vendors[msg.sender].agent = agent;
        emit AgentChanged(msg.sender, agent);
    }

    // ------------------------------------------------------------------- reads

    function isRegistered(address owner) external view returns (bool) {
        return _vendors[owner].registeredAt != 0;
    }

    /// @notice True only if (chainId, token, payTo) is one of the vendor's routes in force now.
    ///         An address that is merely proposed is not payable.
    function isPayable(address owner, uint64 chainId, address token, address payTo) external view returns (bool) {
        Route[] storage routes = _routes[owner];
        for (uint256 i = 0; i < routes.length; i++) {
            Route storage r = routes[i];
            if (r.chainId == chainId && r.token == token && r.payTo == payTo) return true;
        }
        return false;
    }

    /// @notice Everything a payer needs in one call.
    function getVendor(address owner)
        external
        view
        returns (
            Vendor memory vendor,
            Route[] memory routes,
            Route[] memory pendingRoutes,
            uint64 pendingEta
        )
    {
        return (_vendors[owner], _routes[owner], _pendingRoutes[owner], _pendingEta[owner]);
    }

    // ----------------------------------------------------------------- helpers

    function _requireVendor(address owner) private view {
        if (_vendors[owner].registeredAt == 0) revert NotRegistered();
    }

    function _checkName(string calldata name) private pure {
        uint256 n = bytes(name).length;
        if (n == 0 || n > MAX_NAME_BYTES) revert BadName();
    }

    function _checkRoutes(Route[] calldata routes) private pure {
        if (routes.length == 0 || routes.length > MAX_ROUTES) revert BadRoutes();
        for (uint256 i = 0; i < routes.length; i++) {
            Route calldata r = routes[i];
            if (r.chainId == 0 || r.token == address(0) || r.payTo == address(0)) revert BadRoutes();
            for (uint256 j = 0; j < i; j++) {
                if (routes[j].chainId == r.chainId && routes[j].token == r.token) {
                    revert DuplicateRoute(r.chainId, r.token);
                }
            }
        }
    }

    function _copy(Route[] storage target, Route[] calldata source) private {
        while (target.length > 0) target.pop();
        for (uint256 i = 0; i < source.length; i++) target.push(source[i]);
    }
}
